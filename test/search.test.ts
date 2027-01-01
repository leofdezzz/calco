import { afterEach, expect, it, vi } from 'vitest';
import { distinct, searchSongs, typedSong, youtubeUrl } from '../src/search';

const track = (trackName: string, artistName: string, year: string) => ({ trackName, artistName, releaseDate: `${year}-01-01T00:00:00Z`, trackViewUrl: 'https://music.apple.com/x' });

it('lists each song once, keeps live versions apart and finds the first year', () => {
  const out = distinct([
    track('De Música Ligera (Remasterizado)', 'Soda Stereo', '2007'),
    track('De Música Ligera', 'Soda Stereo', '1990'),
    track('De Música Ligera (En Vivo)', 'Soda Stereo', '1997'),
    { artistName: 'No title' },
  ]);
  expect(out.map((f) => [f.title, f.year])).toEqual([['De Música Ligera', '1990'], ['De Música Ligera (En Vivo)', '1997']]);
});

it('takes the year from a later entry when the first one has no date', () => {
  const [song] = distinct([{ trackName: 'Creep', artistName: 'Radiohead' }, track('Creep (Remastered)', 'Radiohead', '1992')]);
  expect(song.year).toBe('1992');
});

const covers = [
  track('Creep (Radiohead Cover)', 'Sunfly House Band', '2021'),
  track('Creep', 'Ameritz Karaoke', '2015'),
  track('Creep', 'Radiohead', '1992'),
  track('Take Cover', 'Mr. Big', '1996'),
];
it('says which songs are covers and puts them last', () => {
  expect(distinct(covers, 'creep').map((f) => [f.title, f.artist])).toEqual([
    ['Creep', 'Radiohead'],
    ['Take Cover', 'Mr. Big'],
    ['Creep (Radiohead Cover)', 'Sunfly House Band'],
    ['Creep', 'Ameritz Karaoke'],
  ]);
});
it('keeps the order of the catalogue when the search asks for covers', () => {
  expect(distinct(covers, 'creep cover').map((f) => f.artist)).toEqual(['Sunfly House Band', 'Ameritz Karaoke', 'Radiohead', 'Mr. Big']);
});

it('returns every song, so the finder can show more', () => {
  expect(distinct(Array.from({ length: 30 }, (_, i) => track(`Song ${i}`, 'Metallica', '1986')))).toHaveLength(30);
});

it('looks on YouTube for just what was typed when the catalogue does not have the song', () => {
  const url = new URL(youtubeUrl(typedSong('  creep radiohead ')));
  expect(url.searchParams.get('search_query')).toBe('creep radiohead');
});

afterEach(() => vi.unstubAllGlobals());

it('rejects when the catalogue answers with an error, so the finder can explain it instead of showing nothing', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
  await expect(searchSongs('soda stereo')).rejects.toThrow('search 503');
});

it('rejects when the catalogue cannot be reached', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  await expect(searchSongs('soda stereo')).rejects.toThrow('Failed to fetch');
});
