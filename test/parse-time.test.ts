import { describe, expect, it } from 'vitest';
import { parseTime, readStart, showTime } from '../src/parse-time';

describe('parseTime', () => {
  it.each([
    ['95', 95],
    ['95.5', 95.5],
    ['0', 0],
    ['1:35', 95],
    ['1:35.5', 95.5],
    ['1:35,5', 95.5],
    ['0:05', 5],
    ['72:00', 4320],
    [' 1:35 ', 95],
  ])('reads "%s"', (text, seconds) => expect(parseTime(text)).toBe(seconds));

  it.each(['', '   ', '-5', '-1:35', '1:-5', '+5', '1:60', '1:75.5', '1:5', '1:005', '1:', ':35', '95s', '1:35 min', '1:02:03', '95.', '.5', '1.5.2', '1e2', '0x10', 'Infinity', 'abc'])(
    'does not take "%s"',
    (text) => expect(parseTime(text)).toBeNull(),
  );
});

describe('showTime', () => {
  it.each([
    [0, '0:00'],
    [5, '0:05'],
    [9.5, '0:09.5'],
    [59.999, '0:59.99'],
    [60, '1:00'],
    [95.5, '1:35.5'],
    [95.55, '1:35.55'],
    [600, '10:00'],
  ])('shows %d as %s', (seconds, text) => expect(showTime(seconds)).toBe(text));

  it('can be read back, and never as a later time', () => {
    for (let x = 0; x < 400; x += 0.7391) {
      const back = parseTime(showTime(x))!;
      expect(back).toBeLessThanOrEqual(x + 1e-6);
      expect(back).toBeGreaterThan(x - 0.0101);
    }
  });
});

describe('readStart', () => {
  const last = 172.3456;
  it('takes every time from the start to the last one that fits', () => {
    expect(readStart('0', last)).toBe(0);
    expect(readStart('2:35', last)).toBe(155);
    expect(readStart('172.3456', last)).toBe(last);
    expect(readStart(showTime(last), last)).toBe(172.34);
  });
  it('tells a time outside the song from text that is not a time', () => {
    expect(readStart('172.35', last)).toBe('range');
    expect(readStart('9'.repeat(400), last)).toBe('range');
    expect(readStart('-1', last)).toBe('format');
    expect(readStart('', last)).toBe('format');
  });
});
