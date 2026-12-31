import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EQ } from '../src/dsp/eq';
import type { Player as PlayerClass } from '../src/audio/player';

type ParamCall = [target: number, startTime: number, timeConstant: number];

class FakeAudioParam {
  value: number;
  calls: ParamCall[] = [];

  constructor(value = 0) {
    this.value = value;
  }

  setTargetAtTime(target: number, startTime: number, timeConstant: number) {
    this.calls.push([target, startTime, timeConstant]);
  }
}

class FakeAudioNode {
  connections: FakeAudioNode[] = [];
  disconnected = false;

  connect<T extends FakeAudioNode>(dest: T): T {
    this.connections.push(dest);
    return dest;
  }

  disconnect() {
    this.disconnected = true;
  }
}

class FakeGainNode extends FakeAudioNode {
  gain: FakeAudioParam;

  constructor(_ctx: FakeAudioContext, opts?: { gain?: number }) {
    super();
    this.gain = new FakeAudioParam(opts?.gain ?? 1);
  }
}

class FakeAnalyserNode extends FakeAudioNode {
  fftSize: number;

  constructor(_ctx: FakeAudioContext, opts?: { fftSize?: number }) {
    super();
    this.fftSize = opts?.fftSize ?? 2048;
  }
}

class FakeBiquadFilterNode extends FakeAudioNode {
  type: BiquadFilterType;
  frequency: number;
  Q: number;
  gain = new FakeAudioParam(0);

  constructor(_ctx: FakeAudioContext, opts: { type: BiquadFilterType; frequency: number; Q: number }) {
    super();
    this.type = opts.type;
    this.frequency = opts.frequency;
    this.Q = opts.Q;
  }
}

class FakeDelayNode extends FakeAudioNode {
  maxDelayTime: number;
  delayTime: FakeAudioParam;

  constructor(_ctx: FakeAudioContext, opts: { maxDelayTime: number; delayTime: number }) {
    super();
    this.maxDelayTime = opts.maxDelayTime;
    this.delayTime = new FakeAudioParam(opts.delayTime);
  }
}

class FakeDynamicsCompressorNode extends FakeAudioNode {
  options: DynamicsCompressorOptions;

  constructor(_ctx: FakeAudioContext, opts: DynamicsCompressorOptions) {
    super();
    this.options = opts;
  }
}

class FakeAudioBufferSourceNode extends FakeAudioNode {
  static created: FakeAudioBufferSourceNode[] = [];
  buffer: AudioBuffer | null;
  loop: boolean;
  starts: number[] = [];
  stops = 0;

  constructor(_ctx: FakeAudioContext, opts: { buffer: AudioBuffer | null; loop?: boolean }) {
    super();
    this.buffer = opts.buffer;
    this.loop = opts.loop ?? false;
    FakeAudioBufferSourceNode.created.push(this);
  }

  start(when = 0) {
    this.starts.push(when);
  }

  stop() {
    this.stops += 1;
  }
}

class FakeAudioContext {
  static last: FakeAudioContext | null = null;
  options: AudioContextOptions | undefined;
  currentTime = 0;
  destination = new FakeAudioNode();
  resumes = 0;

  constructor(opts?: AudioContextOptions) {
    this.options = opts;
    FakeAudioContext.last = this;
  }

  resume = vi.fn(async () => {
    this.resumes += 1;
  });

  decodeAudioData = vi.fn(async (_data: ArrayBuffer) => fakeBuffer(1));
}

class FakeIrNode {
  static created: FakeIrNode[] = [];
  input = new FakeAudioNode();
  output = new FakeAudioNode();
  mixes: number[] = [];
  loads: [buffer: AudioBuffer | null, options?: { mix?: number; normalize?: boolean }][] = [];

  constructor(_ctx: BaseAudioContext) {
    FakeIrNode.created.push(this);
  }

  load(buffer: AudioBuffer | null, options?: { mix?: number; normalize?: boolean }) {
    this.loads.push([buffer, options]);
  }

  setMix(mix: number) {
    this.mixes.push(mix);
  }
}

class FakeNamNode extends FakeAudioNode {
  inputGain = new FakeAudioParam(1);
  loadModel = vi.fn(async (_json: string) => ({}));
}

class FakeLiveInput {
  static last: FakeLiveInput | null = null;
  output = new FakeAudioNode();
  closed = 0;
  options: { deviceId?: string } | undefined;

  constructor(options?: { deviceId?: string }) {
    this.options = options;
    FakeLiveInput.last = this;
  }

  close() {
    this.closed += 1;
  }

  static open = vi.fn(async (_ctx: AudioContext, options?: { deviceId?: string }) => new FakeLiveInput(options));
}

const namNode = new FakeNamNode();
const attach = vi.fn(async (_ctx: BaseAudioContext, _assets?: { assetBaseUrl?: string }) => ({
  createNode: vi.fn(async () => namNode),
}));

vi.mock('neural-amp-modeler-wasm', () => ({
  IrNode: FakeIrNode,
  LiveInput: FakeLiveInput,
  NamEngine: { attach },
}));

function fakeBuffer(duration: number): AudioBuffer {
  return { duration } as AudioBuffer;
}

function lastCall(param: FakeAudioParam): ParamCall | undefined {
  return param.calls.at(-1);
}

/** Creates a Player through Player.create() and resolves the graph's internal nodes from its wiring. */
async function createPlayer() {
  vi.resetModules();
  vi.stubGlobal('document', { baseURI: 'https://calco.test/app/index.html' });
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('GainNode', FakeGainNode);
  vi.stubGlobal('AnalyserNode', FakeAnalyserNode);
  vi.stubGlobal('BiquadFilterNode', FakeBiquadFilterNode);
  vi.stubGlobal('DelayNode', FakeDelayNode);
  vi.stubGlobal('DynamicsCompressorNode', FakeDynamicsCompressorNode);
  vi.stubGlobal('AudioBufferSourceNode', FakeAudioBufferSourceNode);

  const { Player, RATE } = await import('../src/audio/player');
  const player: PlayerClass = await Player.create();
  const ctx = FakeAudioContext.last!;

  const [cab, reverb] = FakeIrNode.created;
  const eq: FakeBiquadFilterNode[] = [];
  let node: FakeAudioNode = cab!.output;
  for (let i = 0; i < EQ.length; i++) {
    const next = node.connections[0] as FakeBiquadFilterNode;
    eq.push(next);
    node = next;
  }
  const echo = node.connections.find((n): n is FakeDelayNode => n instanceof FakeDelayNode)!;
  const echoLevel = echo.connections.find((n): n is FakeGainNode => n.connections.includes(reverb!.input))!;
  const volume = reverb!.output.connections[0] as FakeGainNode;
  const rigOut = volume.connections[0] as FakeGainNode;

  return { player, ctx, cab: cab!, reverb: reverb!, eq, echo, echoLevel, volume, rigOut, RATE };
}

beforeEach(() => {
  FakeAudioContext.last = null;
  FakeAudioBufferSourceNode.created = [];
  FakeIrNode.created = [];
  FakeLiveInput.last = null;
  FakeLiveInput.open.mockClear();
  attach.mockClear();
  namNode.connections = [];
  namNode.inputGain.calls = [];
  namNode.loadModel.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('creates the audio context and attaches the NAM engine relative to document.baseURI', async () => {
  const { ctx, eq, echo, RATE } = await createPlayer();

  expect(ctx.options).toEqual({ sampleRate: RATE, latencyHint: 'interactive' });
  expect(attach).toHaveBeenCalledTimes(1);
  expect(attach).toHaveBeenCalledWith(ctx, { assetBaseUrl: 'https://calco.test/app/engine/' });
  expect(eq.map((f) => ({ type: f.type, frequency: f.frequency, Q: f.Q }))).toEqual(
    EQ.map((b) => ({ type: b.type, frequency: b.freq, Q: b.q })),
  );
  expect(echo.maxDelayTime).toBe(1);
  expect(echo.delayTime.value).toBe(0.4);
});

it('play() resumes the context, loops every supplied buffer at the same start time, and skips null buffers', async () => {
  const { player, ctx } = await createPlayer();
  ctx.currentTime = 2.5;

  await player.play(fakeBuffer(4), null, fakeBuffer(4));

  expect(ctx.resumes).toBe(1);
  expect(player.playing).toBe(true);
  const sources = FakeAudioBufferSourceNode.created;
  expect(sources).toHaveLength(2);
  expect(sources[0]!.loop).toBe(true);
  expect(sources[1]!.loop).toBe(true);
  expect(sources[0]!.starts).toEqual([2.53]);
  expect(sources[1]!.starts).toEqual([2.53]);
  expect(sources[0]!.connections).toHaveLength(1);
  expect(sources[1]!.connections).toHaveLength(1);
  expect(sources[0]!.connections[0]).not.toBe(sources[1]!.connections[0]);
});

it('stops and disconnects previous sources when playing again, and stop() is safe twice', async () => {
  const { player, ctx } = await createPlayer();
  ctx.currentTime = 1;

  await player.play(fakeBuffer(2), fakeBuffer(2), fakeBuffer(2));
  const firstBatch = [...FakeAudioBufferSourceNode.created];
  expect(firstBatch).toHaveLength(3);

  ctx.currentTime = 5;
  await player.play(fakeBuffer(3), null, null);
  for (const s of firstBatch) {
    expect(s.stops).toBe(1);
    expect(s.disconnected).toBe(true);
  }
  const second = FakeAudioBufferSourceNode.created[3]!;
  expect(second.stops).toBe(0);
  expect(second.disconnected).toBe(false);
  expect(second.starts).toEqual([5.03]);

  player.stop();
  expect(player.playing).toBe(false);
  expect(second.stops).toBe(1);
  expect(second.disconnected).toBe(true);

  player.stop();
  expect(player.playing).toBe(false);
  expect(second.stops).toBe(1);
});

it('computes position() before start, mid-loop, after wrap-around, and after stopping', async () => {
  const { player, ctx } = await createPlayer();
  ctx.currentTime = 10;

  expect(player.position).toBe(0);

  await player.play(fakeBuffer(4), null, null);
  // scheduled start is 10.03, loopLength is 4

  ctx.currentTime = 10.01;
  expect(player.position).toBe(0);

  ctx.currentTime = 11.03;
  expect(player.position).toBeCloseTo(0.25, 10);

  ctx.currentTime = 17.03; // 1.75 loops after start
  expect(player.position).toBeCloseTo(0.75, 10);

  player.stop();
  expect(player.position).toBe(0);
});

it('hear() crossfades record/rig with and without backing, and mutes the riff when live input is open', async () => {
  const { player, ctx, rigOut } = await createPlayer();

  await player.play(fakeBuffer(4), fakeBuffer(4), fakeBuffer(4));
  const [recordSrc, riffSrc, backingSrc] = FakeAudioBufferSourceNode.created;
  const recordGain = recordSrc!.connections[0] as FakeGainNode;
  const riffGain = riffSrc!.connections[0] as FakeGainNode;
  const backingGain = backingSrc!.connections[0] as FakeGainNode;

  ctx.currentTime = 1;
  player.hear('record', false);
  expect(lastCall(recordGain.gain)).toEqual([1, 1, 0.015]);
  expect(lastCall(rigOut.gain)).toEqual([0, 1, 0.015]);
  expect(lastCall(backingGain.gain)).toEqual([0, 1, 0.015]);
  expect(lastCall(riffGain.gain)).toEqual([1, 1, 0.015]);

  ctx.currentTime = 2;
  player.hear('record', true);
  expect(lastCall(recordGain.gain)).toEqual([1, 2, 0.015]);
  expect(lastCall(rigOut.gain)).toEqual([0, 2, 0.015]);
  expect(lastCall(backingGain.gain)).toEqual([0, 2, 0.015]);
  expect(lastCall(riffGain.gain)).toEqual([1, 2, 0.015]);

  ctx.currentTime = 3;
  player.hear('rig', false);
  expect(lastCall(recordGain.gain)).toEqual([0, 3, 0.015]);
  expect(lastCall(rigOut.gain)).toEqual([1, 3, 0.015]);
  expect(lastCall(backingGain.gain)).toEqual([0, 3, 0.015]);
  expect(lastCall(riffGain.gain)).toEqual([1, 3, 0.015]);

  ctx.currentTime = 4;
  player.hear('rig', true);
  expect(lastCall(recordGain.gain)).toEqual([0, 4, 0.015]);
  expect(lastCall(rigOut.gain)).toEqual([1, 4, 0.015]);
  expect(lastCall(backingGain.gain)).toEqual([1, 4, 0.015]);
  expect(lastCall(riffGain.gain)).toEqual([1, 4, 0.015]);

  const live = (await player.openLive('mic-1')) as unknown as FakeLiveInput;
  expect(FakeLiveInput.open).toHaveBeenCalledWith(ctx, { deviceId: 'mic-1' });
  expect(live.output.connections).toHaveLength(1);
  expect(player.liveInput).toBe(live);

  ctx.currentTime = 5;
  player.hear('rig', true);
  expect(lastCall(riffGain.gain)).toEqual([0, 5, 0.015]);

  player.closeLive();
  expect(live.output.disconnected).toBe(true);
  expect(live.closed).toBe(1);
  expect(player.liveInput).toBeNull();

  ctx.currentTime = 6;
  player.hear('rig', true);
  expect(lastCall(riffGain.gain)).toEqual([1, 6, 0.015]);
});

it('setRig() schedules exact gain, EQ, reverb, delay, time, and volume values', async () => {
  const { player, ctx, eq, reverb, echo, echoLevel, volume } = await createPlayer();
  ctx.currentTime = 7.25;

  const settings = {
    gain: 6,
    eq: [-3, 1.5, 4, -2, 0.5],
    reverb: 0.3,
    volume: -6,
    delay: 0.25,
    time: 0.375,
  };
  player.setRig(settings);

  expect(lastCall(namNode.inputGain)).toEqual([10 ** (6 / 20), 7.25, 0.02]);
  expect(eq.map((f) => lastCall(f.gain))).toEqual(settings.eq.map((g) => [g, 7.25, 0.02]));
  expect(reverb.mixes).toEqual([0.3]);
  expect(lastCall(echoLevel.gain)).toEqual([0.25, 7.25, 0.02]);
  expect(lastCall(echo.delayTime)).toEqual([0.375, 7.25, 0.05]);
  expect(lastCall(volume.gain)).toEqual([10 ** (-6 / 20), 7.25, 0.02]);
});
