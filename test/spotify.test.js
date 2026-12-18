import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importPlaylists, playlistId, startAuth } from '../spotify.js';

const id = (number) => String(number).padStart(22, '0');
const first = id(1);
const second = id(2);
const inaccessible = id(3);
const track = (number) => ({
  id: id(number), type: 'track', name: `Song ${number}`, artists: [{ name: 'Artist' }],
  uri: `spotify:track:${id(number)}`, external_ids: { isrc: 'ZZAAA2600001' },
});
const session = () => ({
  accessToken: 'test-only', expiresAt: Date.now() + 3_600_000,
});

test('accepts playlist IDs, links, and URIs and requests only Spotify read scopes', () => {
  assert.equal(playlistId(first), first);
  assert.equal(playlistId(`spotify:playlist:${first}`), first);
  assert.equal(playlistId(`https://open.spotify.com/intl-de/playlist/${first}?si=abc`), first);
  assert.equal(playlistId(`https://open.spotify.com.evil/playlist/${first}`), null);
  assert.equal(playlistId(`https://open.spotify.com/track/${first}`), null);
  const redirect = 'http://127.0.0.1:5173/callback';
  const flow = startAuth('a'.repeat(32), redirect);
  const params = new URL(flow.url).searchParams;
  assert.equal(params.get('redirect_uri'), redirect);
  assert.equal(params.get('state'), flow.state);
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(params.get('scope'), 'playlist-read-private playlist-read-collaborative');
  assert.ok(!params.has('code_verifier'));
});

test('imports paginated playlists, deduplicates songs, and reports inaccessible sources', async (t) => {
  const state = session();
  const next = `https://api.spotify.com/v1/playlists/${first}/items?offset=1`;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.href === next) return Response.json({ items: [{ item: track(21) }, { item: null }] });
    if (url.pathname.includes(first)) return Response.json({ items: [{ item: track(20) }], next });
    if (url.pathname.includes(second)) {
      return Response.json({ items: [{ track: track(20) }, { item: { type: 'episode' } }] });
    }
    return new Response(null, { status: 403 });
  });
  const result = await importPlaylists(state, [first, second, inaccessible, first]);
  assert.deepEqual(result.tracks.map(({ id }) => id), [id(20), id(21)]);
  assert.equal(result.tracks[0].isrc, 'ZZAAA2600001');
  assert.equal(result.skipped, 2);
  assert.equal(result.errors[0].id, inaccessible);
  await assert.rejects(importPlaylists(state, [inaccessible]), /Could not read any selected playlist/);
  await assert.rejects(importPlaylists(state, [first], 1), { status: 422 });
});
