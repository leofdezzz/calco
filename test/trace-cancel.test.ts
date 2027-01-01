import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MatchReply } from '../src/workers/analyze';

const SECONDS = 4;
const tone = (rate: number) => Float32Array.from({ length: SECONDS * rate }, (_, i) => Math.sin(i / 20) / 2);

class FakeBuffer {
  numberOfChannels = 2;
  length: number;
  duration = SECONDS;
  rate: number;
  constructor(rate: number) {
    this.rate = rate;
    this.length = SECONDS * rate;
  }
  getChannelData() {
    return tone(this.rate);
  }
  copyToChannel() {}
}
class FakeContext {
  destination = {};
  rate: number;
  constructor(_channels: number, _length: number, rate: number) {
    this.rate = rate;
  }
  decodeAudioData = async () => new FakeBuffer(this.rate);
  startRendering = async () => new FakeBuffer(this.rate);
}

interface FakeWorker {
  url: string;
  sent: { id: number; type: string }[];
  onmessage: ((e: { data: unknown }) => void) | null;
}
let workers: FakeWorker[];

beforeEach(() => {
  vi.resetModules();
  workers = [];
  vi.stubGlobal('localStorage', { getItem: () => 'en' });
  vi.stubGlobal('document', { baseURI: 'https://x.test/', documentElement: { dataset: {} } });
  vi.stubGlobal('location', { hash: '', search: '', pathname: '/' });
  vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(8)));
  vi.stubGlobal('OfflineAudioContext', FakeContext);
  vi.stubGlobal('AudioBuffer', class extends FakeBuffer {
    constructor(o: { sampleRate: number }) {
      super(o.sampleRate);
    }
  });
  vi.stubGlobal('AudioBufferSourceNode', class {
    connect() {}
    start() {}
  });
  vi.stubGlobal('Worker', class implements FakeWorker {
    url: string;
    sent: FakeWorker['sent'] = [];
    onmessage: FakeWorker['onmessage'] = null;
    constructor(url: URL) {
      this.url = url.href;
      workers.push(this);
    }
    postMessage(m: FakeWorker['sent'][number]) {
      this.sent.push(m);
    }
    terminate() {}
  });
});
afterEach(() => vi.unstubAllGlobals());

const reply: MatchReply = {
  print: { spectrum: [1] } as MatchReply['print'],
  matches: [{ amp: 'deluxe', cab: 'mesa', gain: 0, eq: [0, 0, 0, 0, 0], di: 'Cream', spectrumError: 1 } as MatchReply['matches'][number]],
  echo: null,
  levels: {},
};
const worker = (name: string) => workers.findLast((w) => w.url.includes(name))!;
const settle = () => new Promise((r) => setTimeout(r));

/** Opens a song and traces it up to the point where the analysis is asked for. */
async function untilMatching() {
  const store = await import('../src/store');
  await store.openSong(new File(['x'], 'first.wav'));
  store.trace();
  worker('separate').onmessage!({ data: { type: 'done', left: tone(44100), right: tone(44100) } });
  await vi.waitFor(() => expect(worker('analyze')?.sent).toHaveLength(1));
  expect(store.stage.value).toBe('working');
  return store;
}
async function answer(data: { value: MatchReply } | { error: string } = { value: reply }) {
  const w = worker('analyze');
  w.onmessage!({ data: { id: w.sent.at(-1)!.id, ...data } });
  await settle();
}

it('shows the traced guitar when nothing interrupts the analysis', async () => {
  const store = await untilMatching();
  await answer();
  expect(store.stage.value).toBe('traced');
  expect(store.stem.value).not.toBeNull();
  expect(store.ampId.value).toBe('deluxe');
});

it('stays cancelled when the analysis answers later', async () => {
  const store = await untilMatching();
  store.cancel();
  await answer();
  expect(store.stage.value).toBe('song');
  expect(store.stem.value).toBeNull();
});

it.each([{ value: reply }, { error: 'prints 503' }])('stays closed when the analysis of a closed song ends with %o', async (data) => {
  const store = await untilMatching();
  store.closeSong();
  await answer(data);
  expect(store.stage.value).toBe('empty');
  expect(store.stem.value).toBeNull();
  expect(store.error.value).toBeNull();
});

it('does not give the guitar of one song to the next', async () => {
  const store = await untilMatching();
  await store.openSong(new File(['x'], 'second.wav'));
  await answer();
  expect(store.song.value?.title).toBe('second');
  expect(store.stage.value).toBe('song');
  expect(store.stem.value).toBeNull();
});

it('goes back to the song when the analysis fails', async () => {
  const store = await untilMatching();
  await answer({ error: 'prints 503' });
  expect(store.stage.value).toBe('song');
  expect(store.error.value).not.toBeNull();
});

it('goes back to the song when the analysis of the demo fails', async () => {
  const store = await import('../src/store');
  const opening = store.openDemo();
  await vi.waitFor(() => expect(worker('analyze')?.sent).toHaveLength(1));
  await answer({ error: 'prints 503' });
  await opening;
  expect(store.stage.value).toBe('song');
  expect(store.error.value).not.toBeNull();
});
