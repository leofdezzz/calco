import { batch, computed, effect, signal } from '@preact/signals';
import { AMPS, RIFFS, type AmpInfo } from './catalog';
import { bakeIr } from './dsp/cab-ir';
import type { Echo } from './dsp/echo';
import { zip } from './dsp/zip';
import { fromHash, toHash, type LibrarySound, type Sound } from './share';
import { Player, RATE } from './audio/player';
import { activeLevel, loudest } from './dsp/features';
import { levelAt, type Match } from './dsp/match';
import type { MatchReply } from './workers/analyze';
import type { SeparateReply } from './workers/separate';
import { encodeWav } from './dsp/wav';
import { num, t, type Key } from './i18n';
import { loadSession, saveSession } from './session';
import { namProblem } from './nam-file';
import { listenToTab, NoTabAudio } from './audio/listen';
import { ampText, formatSettingsText } from './settings-text';
import type { Found } from './search';
import { fetchModelJson, fetchTone, finishSelect, openSelect, type T3kModel, type T3kTone } from './tone3000';

const base = new URL('./', document.baseURI).href;
const MODEL_RATE = 44100;
/** Both sides play at this level, so louder never wins the comparison. */
const LISTEN_LEVEL = -20;

export interface Amp extends AmpInfo { json?: string; tone?: T3kTone; models?: T3kModel[]; modelId?: number }
export interface Stereo { left: Float32Array; right: Float32Array }
export interface Song extends Stereo { title: string; demo: boolean }
export type Stage = 'empty' | 'song' | 'working' | 'traced' | 'shared';

export const stage = signal<Stage>('empty');
export const song = signal<Song | null>(null);
export const region = signal({ start: 0, length: 16 });
export const progress = signal<{ text: string; value: number | null }>({ text: '', value: null });
export const error = signal<string | null>(null);
export const notice = signal<string | null>(null);
export const stem = signal<Stereo | null>(null);
export const tracedRegion = signal({ start: 0, length: 16 });
export const print = signal<number[] | null>(null);
export const matches = signal<Match[]>([]);
/** The delay heard on the record, if any. */
export const echo = signal<Echo | null>(null);
/** A sound opened from a link or the library, with no song behind it. */
export const shared = signal<Sound | null>(null);
export const library = signal<LibrarySound[]>([]);
const ampLevels = signal<Record<string, [number, number][]>>({});
export const extraAmps = signal<Amp[]>([]);
export const amps = computed<Amp[]>(() => [...AMPS, ...extraAmps.value]);

export const ampId = signal('jcm800');
export const cabId = signal('celestion');
export const settings = signal({ gain: 0, eq: [0, 0, 0, 0, 0], reverb: 0, volume: 0, delay: 0, time: 0.4 });
type Marks = Pick<Match, 'gain' | 'cab' | 'eq'> & { spectrum?: number[] };
export const suggestion = computed<Marks | null>(() => matches.value.find((m) => m.amp === ampId.value) ?? (shared.value?.amp === ampId.value ? shared.value : null));
/** Red marks for the two delay knobs. */
export const delayMark = computed(() => {
  const s = shared.value;
  if (s) return s.delay > 0 ? { delay: s.delay, time: s.time } : null;
  return echo.value && { delay: Math.round(echo.value.mix * 100) / 100, time: Math.round(echo.value.time * 1000) / 1000 };
});
export const amp = computed<Amp>(() => amps.value.find((a) => a.id === ampId.value) ?? AMPS[4]);

export const side = signal<'record' | 'rig'>('record');
export const recordMode = signal<'guitar' | 'song'>('guitar');
export const source = signal<string>('pop-punk');
export const withBand = signal(false);
export const playing = signal(false);
export const previewing = signal(false);
export const devices = signal<MediaDeviceInfo[]>([]);
export const liveInfo = signal<{ deviceId: string; channels: number; channel: number } | null>(null);
export const levelling = signal(false);
export const t3kSplash = signal(false);

let player: Promise<Player> | null = null;
let current: Player | null = null;
const getPlayer = () => (player ??= Player.create().then((p) => {
  current = p;
  effect(() => {
    const s = settings.value;
    const points = ampLevels.value[ampId.value];
    const makeup = points ? Math.min(24, LISTEN_LEVEL - levelAt(points, s.gain)) : 0;
    p.setRig({ ...s, volume: s.volume + makeup });
  });
  effect(() => p.hear(side.value, withBand.value));
  void fetchBuffer('irs/plate.wav').then((b) => p.setRoom(b));
  return p;
}));
export const activePlayer = () => current;

const fail = (key: Key, ...args: string[]) => (error.value = t(key, ...args));

// Files

const files = new Map<string, Promise<ArrayBuffer>>();
function file(path: string): Promise<ArrayBuffer> {
  let f = files.get(path);
  if (!f) {
    f = fetch(base + path).then((r) => {
      if (!r.ok) throw new Error(`${path} ${r.status}`);
      return r.arrayBuffer();
    });
    f.catch(() => files.delete(path));
    files.set(path, f);
  }
  return f.then((b) => b.slice(0));
}
const decodeAt = (data: ArrayBuffer, rate: number) => new OfflineAudioContext(2, 1, rate).decodeAudioData(data);
const fetchBuffer = (path: string) => file(path).then((d) => decodeAt(d, RATE));

function toStereo(b: AudioBuffer): Stereo {
  const left = b.getChannelData(0).slice();
  return { left, right: b.numberOfChannels > 1 ? b.getChannelData(1).slice() : left };
}
const slice = (s: Stereo, r: { start: number; length: number }): Stereo => {
  const a = Math.round(r.start * MODEL_RATE);
  const b = a + Math.round(r.length * MODEL_RATE);
  return { left: s.left.slice(a, b), right: s.right.slice(a, b) };
};
const mono = (s: Stereo) => s.left.map((x, i) => (x + s.right[i]) / 2);

async function resample(s: Stereo): Promise<Stereo> {
  const ctx = new OfflineAudioContext(2, Math.round((s.left.length * RATE) / MODEL_RATE), RATE);
  const b = new AudioBuffer({ length: s.left.length, numberOfChannels: 2, sampleRate: MODEL_RATE });
  b.copyToChannel(s.left as Float32Array<ArrayBuffer>, 0);
  b.copyToChannel(s.right as Float32Array<ArrayBuffer>, 1);
  const n = new AudioBufferSourceNode(ctx, { buffer: b });
  n.connect(ctx.destination);
  n.start();
  return toStereo(await ctx.startRendering());
}
async function playable(s: Stereo, level: number | null): Promise<AudioBuffer> {
  const r = await resample(s);
  const g = level === null ? 1 : 10 ** (level / 20);
  const b = new AudioBuffer({ length: r.left.length, numberOfChannels: 2, sampleRate: RATE });
  const fade = 480;
  [r.left, r.right].forEach((ch, c) => {
    b.copyToChannel(ch.map((x, i) => x * g * Math.min(1, i / fade, (ch.length - i) / fade)) as Float32Array<ArrayBuffer>, c);
  });
  return b;
}

// Song

/** True while a file is being read, so nothing reloads the page or looks idle meanwhile. */
export const opening = signal(false);

export async function openSong(f: File): Promise<void> {
  error.value = null;
  if (/\.nam$/i.test(f.name)) return importNam(f);
  opening.value = true;
  try {
    await openAudio(await f.arrayBuffer(), f.name.replace(/\.[^.]+$/, ''));
  } catch (e) {
    console.error('Reading the file failed:', e);
    fail('errRead', f.name);
  } finally {
    opening.value = false;
  }
}
async function openAudio(data: ArrayBuffer, title: string) {
  let buffer: AudioBuffer;
  try {
    buffer = await decodeAt(data, MODEL_RATE);
  } catch (e) {
    console.error('Decoding failed:', e);
    return void fail('errDecode', title);
  }
  setSong({ ...toStereo(buffer), title, demo: false });
}

export const LISTEN_SECONDS = 30;
/** Seconds left while recording a tab; null when not. */
export const listening = signal<number | null>(null);
let stopListening: AbortController | null = null;
export const finishListening = () => stopListening?.abort();

export async function listen(found: Found | null) {
  if (stopListening) return;
  error.value = null;
  stopListening = new AbortController();
  try {
    const data = await listenToTab(LISTEN_SECONDS, (left) => (listening.value = left), stopListening.signal);
    listening.value = null;
    opening.value = true;
    const buffer = await decodeAt(data, MODEL_RATE);
    const s = toStereo(buffer);
    if (activeLevel(mono(s)) < -65) return void fail('errSilentTab');
    setSong({ ...s, title: found ? [found.title, found.artist].filter(Boolean).join(', ') : t('tabTitle'), demo: false });
  } catch (e) {
    if (e instanceof NoTabAudio) fail('errNoTabAudio');
    // Closing the picker is a choice, not an error.
    else if (!(e instanceof DOMException && e.name === 'NotAllowedError')) {
      console.error('Listening failed:', e);
      fail('errListen');
    }
  } finally {
    stopListening = null;
    listening.value = null;
    opening.value = false;
  }
}
function setSong(s: Song) {
  const length = s.left.length / MODEL_RATE;
  if (length < 3) return void fail('errShort');
  // Only when needed: cancelling also drops the loaded separation model.
  if (stage.value === 'working') cancel();
  stopAll();
  const window = Math.min(16, length);
  // Songs rarely open with the part people want; start on the loudest stretch.
  const energy = loudest(mono(s), window, MODEL_RATE);
  clearHash();
  batch(() => {
    shared.value = null;
    echo.value = null;
    song.value = s;
    region.value = { start: Math.min(length - window, energy.byteOffset / 4 / MODEL_RATE), length: window };
    stem.value = null;
    matches.value = [];
    print.value = null;
    stage.value = 'song';
  });
}
export async function openDemo() {
  error.value = null;
  try {
    const [mix, guitar] = await Promise.all(['demo/song.mp3', 'demo/guitar.mp3'].map((p) => file(p).then((d) => decodeAt(d, MODEL_RATE))));
    const s = toStereo(mix);
    setSong({ ...s, title: 'Calco demo', demo: true });
    region.value = { start: 0, length: Math.min(16, mix.duration) };
    await finishTrace(slice(toStereo(guitar), region.value), region.value);
  } catch {
    fail('errAudio');
  }
}
export function closeSong() {
  cancel();
  stopAll();
  clearHash();
  batch(() => {
    shared.value = null;
    song.value = null;
    stem.value = null;
    matches.value = [];
    stage.value = 'empty';
  });
  void saveSession(null);
}

// Trace

let separator: Worker | null = null;
/** Changes when a trace starts or is cancelled, so a late analysis cannot land on another song. */
let traceToken = 0;
export function cancel() {
  traceToken++;
  separator?.terminate();
  separator = null;
  if (stage.value === 'working') stage.value = 'song';
}
export function trace() {
  const s = song.value;
  if (!s) return;
  stopAll();
  error.value = null;
  const r = { ...region.value };
  const cut = slice(s, r);
  progress.value = { text: t('starting'), value: null };
  stage.value = 'working';
  separator ??= new Worker(new URL('./workers/separate.ts', import.meta.url), { type: 'module' });
  const w = separator;
  let ready = false;
  const broke = () => {
    if (separator !== w) return;
    cancel();
    fail(ready ? 'errSeparate' : 'errModel');
  };
  w.onerror = broke;
  w.onmessage = (e: MessageEvent<SeparateReply>) => {
    if (separator !== w) return;
    const m = e.data;
    if (m.type === 'download') progress.value = { text: t('download', Math.floor(m.done * 100)), value: m.done };
    else if (m.type === 'starting') {
      ready = true;
      progress.value = { text: t('starting'), value: null };
    } else if (m.type === 'progress') {
      ready = true;
      document.documentElement.dataset.device = m.device;
      progress.value = { text: t('separating', m.done + 1, m.total), value: (m.done + 0.5) / m.total };
    } else if (m.type === 'error') {
      console.error('Separation failed:', m.message);
      broke();
    } else {
      void finishTrace({ left: m.left, right: m.right }, r).catch(() => fail('errAudio'));
    }
  };
  w.postMessage({ left: cut.left, right: cut.right, cpu: new URLSearchParams(location.search).has('cpu') });
}

async function finishTrace(guitar: Stereo, r: { start: number; length: number }) {
  const token = ++traceToken;
  progress.value = { text: t('matching'), value: null };
  stage.value = 'working';
  const mix = mono(slice(song.value!, r));
  if (activeLevel(mono(guitar)) < activeLevel(mix) - 30) {
    stage.value = 'song';
    return void fail('errQuiet');
  }
  let res: MatchReply;
  try {
    const audio = mono(await resample(guitar));
    if (token !== traceToken) return;
    res = await ask<MatchReply>({ type: 'match', audio });
  } catch (e) {
    if (token !== traceToken) return;
    stage.value = 'song';
    throw e;
  }
  if (token !== traceToken) return;
  batch(() => {
    stem.value = guitar;
    tracedRegion.value = r;
    print.value = res.print.spectrum;
    matches.value = res.matches;
    echo.value = res.echo;
    ampLevels.value = res.levels;
    stage.value = 'traced';
    side.value = 'record';
    recordMode.value = 'guitar';
  });
  pickRiff(res.matches[0].di);
  chooseAmp(res.matches[0].amp);
  void persist();
}

/** Start with the riff closest in character to the song. */
function pickRiff(di: string) {
  const id = di.toLowerCase().replace(' ', '-');
  const related: Record<string, string> = { 'fast-thrash': 'groove-thrash', power: 'pop-punk', fear: 'groove-thrash', honky: 'cream', brit: 'cream', smooth: 'mayer', harmonics: 'jazz-hop', 'jazz-trot': 'jazz-hop' };
  source.value = RIFFS.some((r) => r.id === id) ? id : (related[id] ?? 'pop-punk');
}

let analyzer: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
function ask<T>(message: Record<string, unknown>): Promise<T> {
  if (!analyzer) {
    analyzer = new Worker(new URL('./workers/analyze.ts', import.meta.url), { type: 'module' });
    analyzer.onmessage = (e: MessageEvent<{ id: number; value?: never; error?: string }>) => {
      const w = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (e.data.error) w?.no(new Error(e.data.error));
      else w?.ok(e.data.value as never);
    };
    analyzer.onerror = () => {
      for (const w of waiting.values()) w.no(new Error('analysis stopped'));
      waiting.clear();
      analyzer = null;
    };
  }
  const id = nextId++;
  return new Promise<T>((ok, no) => {
    waiting.set(id, { ok: ok as (v: never) => void, no });
    analyzer!.postMessage({ ...message, id, base });
  });
}

// Rig

export function chooseAmp(id: string) {
  ampId.value = id;
  resetToSuggestion();
  void loadRig();
}
export function resetToSuggestion() {
  const m = suggestion.value;
  if (!m) return;
  const cabChanged = cabId.value !== m.cab;
  cabId.value = m.cab;
  settings.value = { ...settings.value, gain: m.gain, eq: m.eq.map((x) => Math.round(x * 2) / 2), volume: 0, reverb: shared.value?.reverb ?? 0, delay: 0, ...delayMark.value };
  if (cabChanged && current) void loadRig();
}
export function chooseCab(id: string) {
  cabId.value = id;
  void loadRig();
}

const ampJson = (a: Amp) => (a.json ? Promise.resolve(a.json) : file(`models/${a.id}.nam`).then((b) => new TextDecoder().decode(b)));
let loadedAmp = '';
let rigLoad: Promise<void> = Promise.resolve();
/** Bring the audio graph in line with the chosen amp and cab. A no-op until sound has started. */
function loadRig(): Promise<void> {
  return (rigLoad = rigLoad.then(async () => {
    if (!current) return;
    const a = amp.value;
    const key = `${a.id}:${a.modelId ?? ''}`;
    try {
      if (key !== loadedAmp) {
        await current.loadAmp(await ampJson(a));
        loadedAmp = key;
      }
      current.setCab(cabId.value === 'none' ? null : await fetchBuffer(`irs/${cabId.value}.wav`));
    } catch {
      fail('errAudio');
    }
  }));
}

export function settingsText(): string {
  return formatSettingsText(title(), amp.value, cabId.value, settings.value, { t, num });
}
const title = () => song.value?.title ?? shared.value?.song ?? 'Calco';
export const ampName = (a: Amp) => ampText(a, t);

// Taking the sound elsewhere

function download(data: BlobPart, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name.replace(/[\\/:*?"<>|]/g, ' ') }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A zip for the NAM plugin: the capture, the cab with the EQ inside, and the rest in words. */
export async function exportRig() {
  try {
    const a = amp.value;
    const s = settings.value;
    const cab = cabId.value === 'none' ? null : (await fetchBuffer(`irs/${cabId.value}.wav`)).getChannelData(0);
    const text = (x: string) => new TextEncoder().encode(x);
    const extras = [s.delay > 0 && t('delay'), s.reverb > 0 && t('reverb')].filter(Boolean).join(', ');
    const steps = [
      // TONE3000 captures stay on TONE3000: the text links to the tone instead.
      a.tone ? t('exportGet', a.tone.url) : t('exportAmp'),
      t('exportIr'),
      t('exportInput', num(s.gain)),
      ...(extras ? [t('exportExtras', extras)] : []),
    ];
    download(zip([
      ...(a.tone ? [] : [{ name: 'amp.nam', data: text(await ampJson(a)) }]),
      { name: 'cab-and-eq.wav', data: new Uint8Array(encodeWav(bakeIr(cab, s.eq), RATE)) },
      { name: t('exportFile'), data: text(`${settingsText()}\n\n${steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n${a.tone || a.json ? '' : `\n${t('exportCredit')}\n`}`) },
    ]) as Uint8Array<ArrayBuffer>, 'application/zip', `${title()} (Calco).zip`);
  } catch (e) {
    console.error('Export failed:', e);
    fail('errExport');
  }
}

const currentSound = (): Sound | null => {
  const { gain, eq, reverb, delay, time } = settings.value;
  // Added captures live on this computer only, so a link could not bring them back.
  return AMPS.some((a) => a.id === ampId.value) ? { song: title(), amp: ampId.value, cab: cabId.value, gain, eq, reverb, delay, time } : null;
};
export function shareLink(): string | null {
  const s = currentSound();
  return s && location.origin + location.pathname + toHash(s);
}
export async function copyLink() {
  const link = shareLink();
  if (!link) return void fail('errShareOwn');
  await copyText(link, 'linkCopied');
}
async function copyText(text: string, done: Key) {
  try {
    await navigator.clipboard.writeText(text);
    flash(done);
  } catch {
    fail('errCopy');
  }
}

const clearHash = () => location.hash && history.replaceState(null, '', location.pathname + location.search);

export async function loadLibrary() {
  try {
    const list = (await (await fetch(`${base}sounds.json`)).json()) as LibrarySound[];
    library.value = list.flatMap((x) => {
      const s = fromHash(toHash(x));
      return s ? [{ ...s, id: String(x.id), by: String(x.by) }] : [];
    });
  } catch {
    // The page works without it.
  }
}
/** Opens the sound named in the address, if there is one. */
export async function openAddress() {
  if (!/^#(amp|song|sound)=/.test(location.hash)) return;
  const id = new URLSearchParams(location.hash.slice(1)).get('sound');
  if (id && !library.value.length) await loadLibrary();
  const s = id ? library.value.find((x) => x.id === id) : fromHash(location.hash);
  if (!s) return void fail('errLink');
  cancel();
  stopAll();
  error.value = null;
  batch(() => {
    song.value = null;
    stem.value = null;
    matches.value = [];
    print.value = null;
    echo.value = null;
    shared.value = s;
    stage.value = 'shared';
    side.value = 'rig';
  });
  chooseAmp(s.amp);
  try {
    ampLevels.value = await ask({ type: 'levels' });
  } catch {
    fail('errAudio');
  }
}
export async function copySettings() {
  await copyText(settingsText(), 'copied');
}
function flash(key: Key) {
  notice.value = t(key);
  setTimeout(() => (notice.value = null), 2500);
}

export async function importNam(f: File): Promise<void> {
  if (!/\.nam$/i.test(f.name)) return openSong(f);
  error.value = null;
  try {
    const json = await f.text();
    const problem = namProblem(json);
    if (problem) return void fail(problem === 'json' ? 'errNamJson' : 'errNamShape', f.name);
    await addAmp({ id: `file-${f.name}`, name: f.name.replace(/\.nam$/i, ''), json });
  } catch {
    fail('errNam', f.name);
  }
}
async function addAmp(a: Pick<Amp, 'id' | 'name' | 'json' | 'tone' | 'models' | 'modelId'>) {
  const meta = (JSON.parse(a.json!) as { metadata?: { gear_type?: string } }).metadata;
  const hasCab = /cab|rig/i.test(a.tone?.gear ?? meta?.gear_type ?? '');
  notice.value = t('learning', a.name);
  try {
    const riffs = await Promise.all(RIFFS.slice(0, 5).map(async (r) => ({ id: r.name, audio: (await fetchBuffer(`riffs/${r.id}.flac`)).getChannelData(0).slice() })));
    await ask({ type: 'learn', amp: a.id, hasCab, json: a.json, riffs });
    extraAmps.value = [
      ...extraAmps.value.filter((x) => x.id !== a.id),
      { style: 'head', cloth: 'mesh', ...a },
    ];
    if (stem.value) {
      const res = await ask<MatchReply>({ type: 'match', audio: mono(await resample(stem.value)) });
      batch(() => {
        matches.value = res.matches;
        ampLevels.value = res.levels;
      });
    }
    chooseAmp(a.id);
  } finally {
    notice.value = null;
  }
}

// TONE3000

export async function browseTone3000() {
  await persist();
  await openSelect();
}
export async function chooseModel(id: number) {
  const a = amp.value;
  const m = a.models?.find((x) => x.id === id);
  if (!m) return;
  try {
    await addAmp({ ...a, json: await fetchModelJson(m), modelId: m.id });
  } catch {
    fail('errT3k');
  }
}

/** On load: pick up the traced song, and the tone if we are back from TONE3000. */
export async function restore() {
  const returning = new URLSearchParams(location.search).has('state');
  void loadLibrary();
  if (!returning) {
    void saveSession(null);
    return openAddress();
  }
  try {
    const s = await loadSession();
    if (s) {
      song.value = s.song;
      region.value = s.region;
      extraAmps.value = [];
      await finishTrace(s.stem, s.region);
    }
    const id = await finishSelect();
    if (!id) return;
    const { tone, models } = await fetchTone(id);
    const first = models[0];
    if (!first) return void fail('errNoA2');
    await addAmp({ id: `t3k-${tone.id}`, name: tone.title, tone, models, modelId: first.id, json: await fetchModelJson(first) });
  } catch {
    fail('errT3k');
  }
}
async function persist() {
  if (song.value && stem.value) await saveSession({ song: song.value, stem: stem.value, region: tracedRegion.value });
}

// Listening

let recordBuffers: { key: Stereo; guitar: AudioBuffer; song: AudioBuffer; band: AudioBuffer } | null = null;
stem.subscribe(() => { recordBuffers = null; });

async function buffers() {
  const g = stem.value!;
  if (recordBuffers?.key === g) return recordBuffers;
  const mix = slice(song.value!, tracedRegion.value);
  const band: Stereo = { left: mix.left.map((x, i) => x - (g.left[i] ?? 0)), right: mix.right.map((x, i) => x - (g.right[i] ?? 0)) };
  const up = LISTEN_LEVEL - activeLevel(mono(g));
  const mixUp = LISTEN_LEVEL + 3 - activeLevel(mono(mix));
  const [guitar, full, rest] = await Promise.all([playable(g, up), playable(mix, mixUp), playable(band, mixUp)]);
  const result = { key: g, guitar, song: full, band: rest };
  if (stem.value === g) recordBuffers = result;
  return result;
}

let playToken = 0;
export async function play() {
  const token = ++playToken;
  previewing.value = false;
  try {
    const p = await getPlayer();
    await p.ctx.resume();
    await loadRig();
    const b = stem.value ? await buffers() : null;
    const riff = source.value === 'live' ? null : await fetchBuffer(`riffs/${source.value}.flac`);
    if (token !== playToken) return;
    await p.play(b && (recordMode.value === 'song' ? b.song : b.guitar), riff, b && b.band);
    p.hear(side.value, withBand.value);
    playing.value = true;
  } catch {
    fail('errAudio');
  }
}
export function stopAll() {
  playToken++;
  current?.stop();
  playing.value = false;
  previewing.value = false;
}
export const togglePlay = () => (playing.value ? stopAll() : void play());
export function hear(s: 'record' | 'rig') {
  side.value = s;
  if (!playing.value) void play();
}
export function setRecordMode(m: 'guitar' | 'song') {
  recordMode.value = m;
  if (playing.value) void play();
}

export async function preview() {
  if (previewing.value) return stopAll();
  try {
    const p = await getPlayer();
    const b = await playable(slice(song.value!, region.value), 0);
    side.value = 'record';
    await p.play(b, null, null);
    p.hear('record', false);
    previewing.value = true;
  } catch {
    fail('errAudio');
  }
}

export async function setSource(id: string, deviceId?: string) {
  const p = await getPlayer();
  if (id !== 'live') {
    p.closeLive();
    liveInfo.value = null;
    source.value = id;
    side.value = 'rig';
    return void play();
  }
  try {
    const live = await p.openLive(deviceId);
    devices.value = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    liveInfo.value = { deviceId: live.deviceId, channels: live.channelCount, channel: 0 };
    source.value = 'live';
    side.value = 'rig';
    void play();
  } catch {
    fail('errMic');
  }
}
export function setChannel(channel: number) {
  current?.liveInput?.selectChannel(channel);
  if (liveInfo.value) liveInfo.value = { ...liveInfo.value, channel };
}

/** Bring the player's guitar to the level the captures were compared at. */
export async function setLevel() {
  const live = current?.liveInput;
  if (!live || levelling.value) return;
  levelling.value = true;
  live.setGainDb(0);
  const meter = live.meters[live.channel];
  const size = 2400;
  meter.fftSize = 4096;
  const buf = new Float32Array(size);
  const all: number[] = [];
  const end = performance.now() + 4000;
  while (performance.now() < end) {
    await new Promise((r) => setTimeout(r, 50));
    meter.getFloatTimeDomainData(buf);
    all.push(...buf);
  }
  levelling.value = false;
  const level = activeLevel(new Float32Array(all));
  if (level < -65) return void fail('levelQuiet');
  live.setGainDb(Math.max(-24, Math.min(36, -24 - level)));
  flash('levelOk');
}

export async function saveStem() {
  const s = await resample(stem.value!);
  // Mono, 48 kHz, 24-bit: also what TONE3000's search by audio takes.
  download(encodeWav(mono(s), RATE), 'audio/wav', `${song.value!.title} (guitar).wav`);
}
