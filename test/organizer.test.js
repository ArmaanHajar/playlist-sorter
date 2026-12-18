import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { demoCatalog, demoTracks } from '../public/demo.js';
import { parseCatalog, suggestGroups } from '../public/organizer.js';

test('matches exact recordings first, falls back by artist, and keeps unmatched tracks', () => {
  const catalog = parseCatalog('\uFEFFisrc,artist,genre,bpm\r\n'
    + 'ZZ-AAA-26-00001,,"Soul, ""live""",96\r\n'
    + ',Some Artist,Soul,\r\n');
  const groups = suggestGroups([
    { id: 'a', isrc: 'zzaaa2600001', artists: ['SOME ARTIST'] },
    { id: 'b', isrc: '', artists: ['Some Artist'] },
    { id: 'c', isrc: '', artists: ['Other Artist'] },
  ], catalog);
  const tracks = groups.flatMap((group) => group.tracks);
  assert.equal(tracks.find(({ id }) => id === 'a').genre, 'Soul, "live"');
  assert.equal(tracks.find(({ id }) => id === 'a').bpm, 96);
  assert.equal(tracks.find(({ id }) => id === 'b').source, 'Artist estimate');
  assert.equal(tracks.find(({ id }) => id === 'b').bpm, null);
  assert.equal(groups.at(-1).name, 'Needs review');
  assert.deepEqual(groups.at(-1).tracks.map(({ id }) => id), ['c']);
});

test('demo groups contain all tracks and malformed catalogs fail with a useful error', () => {
  const groups = suggestGroups(demoTracks, parseCatalog(demoCatalog));
  assert.deepEqual(groups.map(({ tracks }) => tracks.length), [4, 3, 3, 2, 2]);
  assert.throws(() => parseCatalog('artist,genre,bpm\na,house,122'), /BPM and energy need a recording/);
  assert.throws(() => parseCatalog('artist,genre\na,"house'), /unclosed/);
});

test('the bundled starter catalog sorts known artists without guessing recording tags', async () => {
  const catalog = parseCatalog(await readFile(new URL('../public/starter-catalog.csv', import.meta.url), 'utf8'));
  const groups = suggestGroups([
    { id: 'a', artists: ['Daft Punk'] },
    { id: 'b', artists: ['Miles Davis'] },
    { id: 'c', artists: ['Unlisted test artist'] },
  ], catalog);
  assert.deepEqual(groups.map(({ name }) => name).sort(), ['House', 'Jazz', 'Needs review']);
  assert.ok(groups.slice(0, -1).every(({ tracks: [track] }) =>
    track.source === 'Artist estimate' && track.bpm === null && track.energy === null && track.mood === ''));
});
