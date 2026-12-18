import { deepEqual, equal, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { matchTracks, parseCatalog } from '../public/organizer.js';
import { applyPlan } from '../public/plan.js';
import { readTempoIndex } from '../public/tempo.js';

test('joins recording tempos by exact ISRC, keeps unknowns, and honors supplied BPM', () => {
  const first = 'USABC2600001';
  const second = 'USABC2600002';
  const missing = 'USABC2600003';
  const bytes = new ArrayBuffer(32);
  new Uint8Array(bytes).set(new TextEncoder().encode('PSBPM001'));
  const view = new DataView(bytes);
  view.setUint32(8, 2, true);
  for (const [index, isrc] of [first, second].entries()) {
    const offset = 12 + index * 10;
    const key = BigInt(parseInt(isrc.slice(0, 5), 36)) * 10_000_000n + BigInt(isrc.slice(5));
    view.setBigUint64(offset, key, true);
    view.setUint16(offset + 8, index ? 13200 : 10825, true);
  }
  const tempo = readTempoIndex(bytes);
  const catalog = {
    ...parseCatalog(`isrc,artist,genre,bpm\n,Atlas,House,\n${second},,House,120`),
    tempo,
  };
  const tracks = [first, second, missing].map((isrc, id) => ({ id, title: `Song ${id}`, artists: ['Atlas'], isrc }));
  tracks[0].isrc = 'us-abc-26-00001';
  const matched = matchTracks(tracks, catalog);
  deepEqual(matched.map(({ genre, bpm, bpmSource }) => [genre, bpm, bpmSource]), [
    ['House', 108.25, 'AcousticBrainz'], ['House', 120, ''], ['House', null, ''],
  ]);
  const groups = applyPlan(tracks, catalog, {
    allowOverlap: false,
    playlists: [{
      name: 'Slow house',
      limit: 12,
      rules: [{ field: 'bpm', operator: 'atMost', value: '110', required: true, weight: 1 }],
    }],
  });
  deepEqual(groups.map(({ tracks }) => tracks.map(({ id }) => id)), [[0], [1, 2]]);
  equal(tempo.bpm(''), null);
  throws(() => readTempoIndex(bytes.slice(0, 31)), /incomplete/);
});
