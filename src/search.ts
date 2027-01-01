/**
 * Song search by name, on Apple's public catalogue search. Calco takes the title,
 * artist and year and links back to the store. It does not use the audio previews:
 * their terms only allow them for promoting the store.
 */
export interface Found { title: string; artist: string; year: string; store: string }

export interface Track { trackName?: string; artistName?: string; releaseDate?: string; trackViewUrl?: string }
const LONGEST_WAIT_MS = 10_000;
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export async function searchSongs(text: string, signal?: AbortSignal): Promise<Found[]> {
  const request = new AbortController();
  const cancel = () => request.abort(signal?.reason);
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel);
  const timer = setTimeout(() => request.abort(new Error('search timed out')), LONGEST_WAIT_MS);
  try {
    const res = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term: text.trim(), media: 'music', entity: 'song', limit: '40' })}`, { signal: request.signal });
    if (!res.ok) throw new Error(`search ${res.status}`);
    return distinct(readTracks(await res.json()), text);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

/** Takes what the app can use from an answer, and skips entries without a title or an artist. */
function readTracks(answer: unknown): Track[] {
  const results = (answer as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw new Error('search: unexpected answer');
  return results.flatMap((entry: Record<string, unknown> | null) => {
    const trackName = filled(entry?.trackName), artistName = filled(entry?.artistName);
    if (!trackName || !artistName) return [];
    return [{ trackName, artistName, releaseDate: filled(entry?.releaseDate), trackViewUrl: httpsUrl(entry?.trackViewUrl) }];
  });
}
const filled = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);
const httpsUrl = (value: unknown) => (typeof value === 'string' && URL.canParse(value) && new URL(value).protocol === 'https:' ? value : undefined);

/** Notes in brackets that mean a different recording, so the title keeps them. */
const ANOTHER_TAKE = 'live|en vivo|en directo|acoustic|ac[uú]stic[oa]';
const COVER = 'cover|karaoke|tribute|in the style of|originally performed|made famous';
const NOTE = new RegExp(`\\s*[([](?!.*\\b(?:${ANOTHER_TAKE}|${COVER})\\b).*$`, 'i');
const isCover = (f: Found) => new RegExp(`[([].*\\b(?:${COVER})\\b`, 'i').test(f.title) || /\b(karaoke|tribute)\b/i.test(f.artist);

/**
 * The catalogue lists every remaster and compilation; keep the first of each song, with its earliest year.
 * Covers that say so go last, unless the search asks for them.
 */
export function distinct(tracks: Track[], search = ''): Found[] {
  const songs = new Map<string, Found>();
  for (const r of tracks) {
    if (!r.trackName || !r.artistName) continue;
    const title = r.trackName.replace(NOTE, '') || r.trackName;
    const key = `${plain(title)}|${plain(r.artistName)}`;
    const year = r.releaseDate?.slice(0, 4) ?? '';
    const old = songs.get(key);
    if (!old) songs.set(key, { title, artist: r.artistName, year, store: r.trackViewUrl ?? '' });
    else if (year && (!old.year || year < old.year)) old.year = year;
  }
  const all = [...songs.values()];
  if (new RegExp(`\\b(?:${COVER})\\b`, 'i').test(search)) return all;
  return [...all.filter((f) => !isCover(f)), ...all.filter(isCover)];
}
/** A song the catalogue does not have, known only by what was typed. */
export const typedSong = (text: string): Found => ({ title: text.trim(), artist: '', year: '', store: '' });
export const youtubeUrl = (f: Found) => `https://www.youtube.com/results?${new URLSearchParams({ search_query: `${f.artist} ${f.title}`.trim() })}`;
