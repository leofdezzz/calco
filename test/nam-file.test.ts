import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { namProblem } from '../src/nam-file';

const models = new URL('../public/models/', import.meta.url);
const bundled = readdirSync(models).filter((f) => f.endsWith('.nam'));
const capture = { version: '0.5.4', metadata: { gear_type: 'amp' }, architecture: 'WaveNet', config: { layers: [] }, weights: [0.1, -0.2], sample_rate: 48000 };
const without = (key: keyof typeof capture) => JSON.stringify({ ...capture, [key]: undefined });

describe('namProblem', () => {
  it('finds the bundled captures', () => expect(bundled.length).toBeGreaterThan(0));
  it.each(bundled)('accepts the bundled %s', (f) => {
    expect(namProblem(readFileSync(new URL(f, models), 'utf8'))).toBeNull();
  });

  it('accepts a capture without metadata', () => {
    expect(namProblem(JSON.stringify(capture))).toBeNull();
    expect(namProblem(without('metadata'))).toBeNull();
  });

  it('accepts a container whose weights are in its submodels', () => {
    expect(namProblem(JSON.stringify({ architecture: 'SlimmableContainer', weights: [], config: { submodels: [{ max_value: 1, model: capture }] } }))).toBeNull();
  });

  it.each([
    ['an empty file', ''],
    ['plain text', 'This is not a capture'],
    ['a file that was cut off', JSON.stringify(capture).slice(0, -20)],
  ])('says that %s is not JSON', (_, text) => {
    expect(namProblem(text)).toBe('json');
  });

  it.each([
    ['null', 'null'],
    ['a number', '42'],
    ['a list', JSON.stringify([capture])],
    ['an empty object', '{}'],
    ['a missing architecture', without('architecture')],
    ['an architecture that is not text', JSON.stringify({ ...capture, architecture: 5 })],
    ['an empty architecture', JSON.stringify({ ...capture, architecture: ' ' })],
    ['missing weights', without('weights')],
    ['weights that are not a list', JSON.stringify({ ...capture, weights: { 0: 0.1 } })],
    ['a missing config', without('config')],
    ['a config that is null', JSON.stringify({ ...capture, config: null })],
    ['a config that is a list', JSON.stringify({ ...capture, config: [] })],
  ])('says that %s is not a capture', (_, text) => {
    expect(namProblem(text)).toBe('capture');
  });
});
