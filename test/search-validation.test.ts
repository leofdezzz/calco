import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { searchSongs } from '../src/search';

const song = { trackName: 'Persiana Americana', artistName: 'Soda Stereo', releaseDate: '1986-11-10T00:00:00Z', trackViewUrl: 'https://music.apple.com/x' };
const answer = (body: unknown) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => body }));
/** A request that never answers, but stops when it is aborted, as fetch does. */
const hang = () => {
  const fetch = vi.fn((_url: string, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason));
  }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([[null], ['busy'], [[song]], [{}], [{ results: null }], [{ results: { 0: song } }]])('rejects the answer %j', async (body) => {
  answer(body);
  await expect(searchSongs('soda stereo')).rejects.toThrow('unexpected answer');
});

it('skips entries without a title or an artist, and keeps the others', async () => {
  answer({ results: [null, 'song', 7, [], { ...song, trackName: 5 }, { ...song, artistName: ' ' }, { trackName: 'No artist' }, song] });
  expect(await searchSongs('soda stereo')).toEqual([{ title: 'Persiana Americana', artist: 'Soda Stereo', year: '1986', store: 'https://music.apple.com/x' }]);
});

it('keeps a song when its date or link cannot be used', async () => {
  const links = ['http://music.apple.com/x', 'javascript:alert(1)', 'music.apple.com/x', 12, null];
  answer({ results: links.map((trackViewUrl, i) => ({ ...song, trackName: `Song ${i}`, releaseDate: 1986, trackViewUrl })) });
  expect(await searchSongs('soda stereo')).toEqual(links.map((_, i) => ({ title: `Song ${i}`, artist: 'Soda Stereo', year: '', store: '' })));
});

it('gives up after 10 seconds without an answer', async () => {
  hang();
  const search = expect(searchSongs('soda stereo')).rejects.toThrow('search timed out');
  await vi.advanceTimersByTimeAsync(9_999);
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  await search;
  expect(vi.getTimerCount()).toBe(0);
});

it('stops when the caller cancels, before or during the request', async () => {
  const fetch = hang(), during = new AbortController();
  const removed = vi.spyOn(during.signal, 'removeEventListener');
  const search = expect(searchSongs('soda', during.signal)).rejects.toThrow('newer search');
  during.abort(new Error('newer search'));
  await search;
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  expect(removed).toHaveBeenCalledOnce();
  await expect(searchSongs('soda', AbortSignal.abort(new Error('newer search')))).rejects.toThrow('newer search');
  expect(vi.getTimerCount()).toBe(0);
});

it('leaves no timer or listener behind after an answer or an error', async () => {
  const caller = new AbortController();
  const added = vi.spyOn(caller.signal, 'addEventListener'), removed = vi.spyOn(caller.signal, 'removeEventListener');
  answer({ results: [song] });
  await searchSongs('soda', caller.signal);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
  await expect(searchSongs('soda', caller.signal)).rejects.toThrow('search 503');
  expect(vi.getTimerCount()).toBe(0);
  expect(removed.mock.calls.map((call) => call[1])).toEqual(added.mock.calls.map((call) => call[1]));
  expect(removed).toHaveBeenCalledTimes(2);
});
