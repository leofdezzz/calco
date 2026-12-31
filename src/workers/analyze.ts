import { OfflineNam } from '../dsp/nam-offline';
import { activeLevel, DI_LEVEL, loudest, measure, type Print } from '../dsp/features';
import { findEcho, type Echo } from '../dsp/echo';
import { levels, match, type AmpPrint, type CabPrint, type Match } from '../dsp/match';

type Request =
  | { id: number; type: 'levels' }
  | { id: number; type: 'match'; audio: Float32Array }
  | { id: number; type: 'learn'; amp: string; hasCab: boolean; json: string; riffs: { id: string; audio: Float32Array }[] };
export interface MatchReply { print: Print; matches: Match[]; echo: Echo | null; levels: Record<string, [number, number][]> }

const GAINS = [-12, -6, 0, 6, 12];
let table: Promise<{ prints: AmpPrint[]; cabs: CabPrint[] }> | null = null;
let nam: Promise<OfflineNam> | null = null;
let base = '';

// A failed download is forgotten, so the next request tries again.
const prints = () =>
  (table ??= fetch(`${base}prints.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`prints ${r.status}`);
      return r.json() as Promise<{ prints: AmpPrint[]; cabs: CabPrint[] }>;
    })
    .catch((err) => {
      table = null;
      throw err;
    }));

const offlineNam = () =>
  (nam ??= fetch(`${base}engine/nam-engine.wasm`)
    .then((r) => {
      if (!r.ok) throw new Error(`engine ${r.status}`);
      return r.arrayBuffer();
    })
    .then((bytes) => OfflineNam.create(() => import(/* @vite-ignore */ `${base}engine/nam-worklet.js`), bytes))
    .catch((err) => {
      nam = null;
      throw err;
    }));

async function handle(m: Request, loading: ReturnType<typeof prints>): Promise<unknown> {
  const t = await loading;
  if (m.type === 'levels') return levels(t.prints);
  if (m.type === 'match') {
    const print = measure(m.audio);
    return { print, matches: match(print, t.prints, t.cabs), echo: findEcho(m.audio), levels: levels(t.prints) } satisfies MatchReply;
  }
  const engine = await offlineNam();
  await engine.load(m.json);
  const learnt: AmpPrint[] = [];
  for (const riff of m.riffs) {
    const x = loudest(riff.audio, 3);
    const level = 10 ** ((DI_LEVEL - activeLevel(x)) / 20);
    for (const gain of GAINS) {
      const y = engine.render(x, level * 10 ** (gain / 20));
      learnt.push({ amp: m.amp, gain, di: riff.id, hasCab: m.hasCab, level: activeLevel(y), ...measure(y) });
    }
  }
  t.prints = [...t.prints.filter((p) => p.amp !== m.amp), ...learnt];
  return null;
}

let queue: Promise<unknown> = Promise.resolve();
onmessage = (e: MessageEvent<Request & { base: string }>) => {
  base = e.data.base;
  // Ask now, not when its turn comes: requests that wait together share one attempt.
  const loading = prints();
  loading.catch(() => {}); // the request itself reports the error
  queue = queue.then(() =>
    handle(e.data, loading).then(
      (value) => postMessage({ id: e.data.id, value }),
      (err) => postMessage({ id: e.data.id, error: err instanceof Error ? err.message : String(err) }),
    ),
  );
};
