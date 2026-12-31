import { afterEach, expect, it, vi } from 'vitest';

type Reply = { id: number; value?: unknown; error?: string };
type Worker = { onmessage: ((e: { data: unknown }) => void) | null };

const BASE = 'https://calco.test/';
const PRINTS = `${BASE}prints.json`;
const ENGINE = `${BASE}engine/nam-engine.wasm`;
const table = () => new Response(JSON.stringify({ prints: [{ amp: 'shipped', gain: 0, level: 0.1 }], cabs: [] }));
const wasm = () => new Response(new ArrayBuffer(8));

const create = vi.fn();
vi.mock('../src/dsp/nam-offline', () => ({ OfflineNam: { create } }));

/** Loads a fresh worker. Each address gives its answers in order and repeats the last one. */
async function load(answers: Record<string, (() => Response | Promise<Response>)[]>) {
  vi.resetModules();
  create.mockReset();
  create.mockResolvedValue({ load: async () => {}, render: (x: Float32Array) => x });
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url);
    const list = answers[url];
    return (list.length > 1 ? list.shift()! : list[0])();
  });
  const waiting = new Map<number, (r: Reply) => void>();
  const order: number[] = [];
  vi.stubGlobal('postMessage', (r: Reply) => {
    order.push(r.id);
    waiting.get(r.id)!(r);
  });
  vi.stubGlobal('onmessage', null); // the module assigns it; the property must exist first (ESM is strict)
  await import('../src/workers/analyze');

  let id = 0;
  const ask = (message: Record<string, unknown>) =>
    new Promise<Reply>((resolve) => {
      waiting.set(++id, resolve);
      (globalThis as unknown as Worker).onmessage!({ data: { id, base: BASE, ...message } });
    });
  return { ask, order, count: (url: string) => calls.filter((c) => c === url).length };
}

const levels = { type: 'levels' };
const learn = (amp: string) => ({
  type: 'learn',
  amp,
  hasCab: false,
  json: '{}',
  riffs: [{ id: 'riff', audio: Float32Array.from({ length: 8820 }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 220 * i) / 44100)) }],
});
const amps = (r: Reply) => Object.keys(r.value as object).sort();

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each<[string, () => Response | Promise<Response>]>([
  ['an HTTP error', () => new Response('nope', { status: 503 })],
  ['a network error', () => Promise.reject(new Error('offline'))],
  ['invalid JSON', () => new Response('<html>')],
])('loads the reference data again after %s', async (_, fail) => {
  const { ask, count } = await load({ [PRINTS]: [fail, table] });

  expect((await ask(levels)).error).toBeTruthy();
  expect(amps(await ask(levels))).toEqual(['shipped']);
  await ask(levels);
  expect(count(PRINTS)).toBe(2); // the attempt that worked is kept
});

it('gives requests that wait together the same attempt, and answers them in order', async () => {
  const { ask, order, count } = await load({ [PRINTS]: [() => new Response('nope', { status: 500 }), table] });

  const replies = await Promise.all([ask(levels), ask(levels), ask(levels)]);

  expect(replies.map((r) => r.error)).toEqual(['prints 500', 'prints 500', 'prints 500']);
  expect(order).toEqual([1, 2, 3]);
  expect(count(PRINTS)).toBe(1);
  expect(amps(await ask(levels))).toEqual(['shipped']);
});

it('loads the engine again after a failed download, and then keeps it', async () => {
  const { ask, count } = await load({ [PRINTS]: [table], [ENGINE]: [() => new Response('nope', { status: 404 }), wasm] });

  expect((await ask(learn('mine'))).error).toBe('engine 404');
  expect(create).not.toHaveBeenCalled(); // an error page is not an engine
  expect((await ask(learn('mine'))).error).toBeUndefined();
  expect((await ask(learn('other'))).error).toBeUndefined();

  expect(count(ENGINE)).toBe(2);
  expect(create).toHaveBeenCalledTimes(1);
  expect(amps(await ask(levels))).toEqual(['mine', 'other', 'shipped']); // imported amps stay in the table
  expect(count(PRINTS)).toBe(1);
});

it('starts the engine again when it could not be set up', async () => {
  const { ask } = await load({ [PRINTS]: [table], [ENGINE]: [wasm] });
  create.mockRejectedValueOnce(new Error('no processor'));

  expect((await ask(learn('mine'))).error).toBe('no processor');
  expect((await ask(learn('mine'))).error).toBeUndefined();
});
