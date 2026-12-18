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

test('ranks by preferences, enforces size and overlap, and keeps unknown tracks for review', () => {
  const exclusive = applyPlan(tracks, catalog, { allowOverlap: false, playlists });
  const ids = (groups) => groups.map((group) => group.tracks.map(({ id }) => id));
  assert.deepEqual(ids(exclusive), [[1], [0], [2]]);
  assert.deepEqual(exclusive[0].tracks[0].reasons, ['MOOD: Driving', 'ENERGY: 0.8']);
  assert.deepEqual(ids(applyPlan(tracks, catalog, { allowOverlap: true, playlists })), [[1], [1, 0], [2]]);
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
