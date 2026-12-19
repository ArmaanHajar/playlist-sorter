import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPlan, validatePlan } from '../public/plan.js';
import { parseCatalog } from '../public/organizer.js';

const tracks = ['First', 'Second', 'Unknown'].map((title, index) => ({ id: index, title, artists: ['Band'] }));
const catalog = parseCatalog('title,artist,genre,bpm,mood,energy\n'
  + 'First,BAND,House,125,Driving,0\nSecond,Band,House,115,Driving,0.8\n');
const rules = [
  { field: 'mood', operator: 'equals', value: 'driving', required: true, weight: 1 },
  { field: 'energy', operator: 'atLeast', value: '0.5', required: false, weight: 4 },
];
const playlists = [{ name: 'One', limit: 1, rules }, { name: 'Two', limit: 2, rules }];
const prefer = (field, operator, value, weight = 1) => ({ field, operator, value: String(value), weight, required: false });
const ids = (groups) => groups.map((group) => group.tracks.map(({ id }) => id));

test('ranks by preferences, enforces size and overlap, and keeps unknown tracks for review', () => {
  const exclusive = applyPlan(tracks, catalog, { allowOverlap: false, playlists });
  assert.deepEqual(ids(exclusive), [[1], [0], [2]]);
  assert.deepEqual(exclusive[0].tracks[0].reasons, ['MOOD: Driving', 'ENERGY: 0.8']);
  assert.deepEqual(ids(applyPlan(tracks, catalog, { allowOverlap: true, playlists })), [[1], [1, 0], [2]]);
});

test('a preferred interval is inclusive and neither half can admit an outlier', () => {
  const band = [prefer('bpm', 'atLeast', 120), prefer('bpm', 'atMost', 125)];
  const run = (rules) => applyPlan(tracks, catalog, { allowOverlap: false, playlists: [{ name: 'Band', limit: 5, rules }] });
  assert.deepEqual(ids(run(band)), [[0], [1, 2]]);
  assert.deepEqual(ids(run([...band, prefer('mood', 'equals', 'Driving'), prefer('genre', 'equals', 'House')])), [[0], [1, 2]]);
  assert.throws(() => run([...band, prefer('bpm', 'atMost', 110)]), /Conflicting bpm/);
});

test('compares relative fit across playlists before filling limits, regardless of order', () => {
  const broad = { name: 'Broad', limit: 2, rules: [prefer('genre', 'equals', 'House', 5),
    prefer('mood', 'equals', 'Driving', 5), prefer('energy', 'atMost', 0.2, 5)] };
  const specific = { name: 'Fast', limit: 1, rules: [prefer('energy', 'atLeast', 0.7), prefer('bpm', 'atLeast', 110)] };
  const run = (playlists) => ids(applyPlan(tracks, catalog, { allowOverlap: false, playlists }));
  assert.deepEqual(run([broad, specific]), [[0], [1], [2]]);
  assert.deepEqual(run([specific, broad]), [[1], [0], [2]]);
});

test('multiple preferences need independent evidence; artist guesses cannot overrule recordings', () => {
  const tags = parseCatalog('artist,title,genre,bpm,energy\nBand,,Pop,,\nBand,Second,Pop,123,0.7');
  const input = tracks.map((track, id) => ({ ...track, isrc: `ZZABC260000${id}` }));
  tags.recent = new Map([[input[0].isrc, { bpm: 123, energy: 0.7 }], [input[2].isrc, { bpm: 123 }]]);
  const style = { name: 'House', limit: 5, rules: [prefer('bpm', 'atLeast', 118, 4), prefer('bpm', 'atMost', 128, 4),
    prefer('energy', 'atMost', 0.8, 3), prefer('genre', 'equals', 'House')] };
  const result = applyPlan(input, tags, { allowOverlap: false, playlists: [style] });
  assert.deepEqual(ids(result), [[0], [1, 2]]);
  assert.deepEqual(result[0].tracks[0].reasons, ['BPM: 123', 'ENERGY: 0.7']);
  const pop = { name: 'Pop', limit: 5, rules: [prefer('genre', 'equals', 'Pop')] };
  assert.deepEqual(ids(applyPlan(input, tags, { allowOverlap: false, playlists: [pop, style] })), [[1, 2], [0], []]);
});

test('accepts measured zero but never treats missing metadata as zero', () => {
  const zero = { field: 'energy', operator: 'equals', value: '0', required: true, weight: 1 };
  const [matched, review] = applyPlan(tracks, catalog, {
    allowOverlap: false, playlists: [{ name: 'Quiet', limit: 5, rules: [zero] }],
  });
  assert.deepEqual(matched.tracks.map(({ id }) => id), [0]);
  assert.deepEqual(review.tracks.map(({ id }) => id), [1, 2]);
});

test('rejects unsupported fields, invalid ranges, extra output, and colliding names', () => {
  const plan = { allowOverlap: false, playlists };
  assert.throws(() => validatePlan({ ...plan, message: 'unrelated' }));
  assert.throws(() => validatePlan({ ...plan, playlists: [playlists[0], playlists[0]] }));
  for (const change of [{ field: 'unknown' }, { operator: 'equals', field: 'energy', value: '2' }, { operator: 'atLeast' }]) {
    const malformed = { ...plan, playlists: [{ ...playlists[0], rules: [{ ...rules[0], ...change }] }] };
    assert.throws(() => validatePlan(malformed));
  }
});
