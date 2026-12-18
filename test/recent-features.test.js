import { deepEqual, equal } from 'node:assert/strict';
import { test } from 'node:test';
import { featuresToCsv, isrcsFromSearch, mbidsFromStats } from '../update-recent-features.js';
import { matchTracks, parseCatalog } from '../public/organizer.js';

test('collects normalized unique ISRCs from MusicBrainz search results', () => {
  const isrcs = isrcsFromSearch({
    recordings: [
      { isrcs: ['us-rc1-76-07839', 'GBAYE0601498'] },
      { isrcs: ['USRC17607839', 'not-an-isrc'] },
      {},
    ],
  });
  deepEqual([...isrcs].sort(), ['GBAYE0601498', 'USRC17607839']);
});

test('collects unique recording IDs from ListenBrainz popularity stats', () => {
  const mbids = mbidsFromStats({
    payload: { recordings: [
      { recording_mbid: 'a'.repeat(36) }, { recording_mbid: 'a'.repeat(36) },
      { recording_mbid: 'b'.repeat(36) }, {}, { recording_mbid: '' },
    ] },
  });
  deepEqual([...mbids], ['a'.repeat(36), 'b'.repeat(36)]);
});

test('keeps only complete feature rows and produces a catalog the engine can read', () => {
  const { rows, csv } = featuresToCsv(['USRC17607839', 'GBAYE0601498', 'XX0000000000'], [
    { isrc: 'USRC17607839', features: { bpm: 143.8, energy: 0.72, danceability: 0.39 } },
    { isrc: 'GBAYE0601498', features: { bpm: 156.2, energy: 0.84 } },
    { isrc: 'XX0000000000', status: 'unavailable' },
  ]);
  equal(rows.length, 1);
  const catalog = parseCatalog(csv);
  equal(catalog.byIsrc.get('USRC17607839').danceability, 0.39);
  equal(catalog.byIsrc.has('GBAYE0601498'), false);
});

test('merges recent recording features and lets a supplied catalog win per field', () => {
  const { csv } = featuresToCsv(['USRC17607839'], [
    { isrc: 'USRC17607839', features: { bpm: 143.8, energy: 0.72, danceability: 0.39 } },
  ]);
  const catalog = {
    ...parseCatalog('isrc,artist,genre,bpm\n,Atlas,House,\nUSRC17607839,,House,120'),
    recent: parseCatalog(csv).byIsrc,
  };
  const [matched] = matchTracks([{ id: 0, title: 'Song', artists: ['Atlas'], isrc: 'USRC17607839' }], catalog);
  equal(matched.bpm, 120);
  equal(matched.bpmSource, '');
  equal(matched.energy, 0.72);
  equal(matched.energySource, 'MeloData');
  equal(matched.danceability, 0.39);
});
