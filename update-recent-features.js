import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { numericTags, parseCatalog } from './public/organizer.js';

// Builds a recording-level feature catalog (every numeric tag the engine supports)
// for recent releases. Recording IDs come from ListenBrainz popularity charts and
// MusicBrainz searches (both CC0); the features come from the MeloData API and are
// cached locally. No imported playlist data is ever sent.
// Usage: MELODATA_API_KEY=... node update-recent-features.js [--limit=500] [--years=3]
const musicbrainz = 'https://musicbrainz.org/ws/2/recording';
const listenbrainz = 'https://api.listenbrainz.org/1/stats/sitewide/recordings';
const melodata = 'https://melodata.voltenworks.com/api/v1';
const userAgent = 'Playlist-Sorter-Catalog/0.2 (https://github.com/ArmaanHajar/playlist-sorter)';
const isrcPattern = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const columns = Object.keys(numericTags);
const header = `isrc,${columns.join(',')}`;
const csvRow = (isrc, values) => [isrc, ...columns.map((name) => (values?.[name] ?? ''))].join(',');

export function isrcsFromSearch(json, into = new Set()) {
  for (const recording of json?.recordings ?? []) {
    for (const isrc of recording.isrcs ?? []) {
      const value = String(isrc).replaceAll('-', '').toUpperCase();
      if (isrcPattern.test(value)) into.add(value);
    }
  }
  return into;
}

export function featuresToCsv(isrcs, tracks) {
  const byIsrc = new Map((tracks ?? []).map((track) => [track.isrc, track.features]));
  const rows = [];
  for (const isrc of isrcs) {
    const features = byIsrc.get(isrc);
    const bpm = features?.bpm;
    const energy = features?.energy;
    const danceability = features?.danceability;
    if (!Number.isFinite(bpm) || !Number.isFinite(energy) || !Number.isFinite(danceability)) continue;
    rows.push(csvRow(isrc, features));
  }
  return { rows, csv: `${header}\n${rows.join('\n')}${rows.length ? '\n' : ''}` };
}

async function get(url, options) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(30_000) });
    if (response.ok) return response.json();
    const retry = Number(response.headers.get('Retry-After'));
    if ([429, 503].includes(response.status) && !(retry > 120)) {
      await sleep((Number.isFinite(retry) && retry > 0 ? retry : 2 ** attempt) * 1000);
      continue;
    }
    throw new Error(`${url} returned HTTP ${response.status}`);
  }
  throw new Error(`${url} kept failing; try again later.`);
}

export function mbidsFromStats(json, into = new Set()) {
  for (const recording of json?.payload?.recordings ?? []) {
    if (typeof recording?.recording_mbid === 'string' && recording.recording_mbid) into.add(recording.recording_mbid);
  }
  return into;
}

async function popularIsrcs(limit) {
  const mbids = new Set();
  for (const range of ['this_year', 'this_month', 'all_time']) {
    const json = await get(`${listenbrainz}?${new URLSearchParams({ count: '100', range })}`,
      { headers: { Accept: 'application/json' } });
    mbidsFromStats(json, mbids);
  }
  const isrcs = new Set();
  const list = [...mbids];
  for (let offset = 0; offset < list.length && isrcs.size < limit; offset += 50) {
    const query = list.slice(offset, offset + 50).map((mbid) => `rid:${mbid}`).join(' OR ');
    const url = `${musicbrainz}?${new URLSearchParams({ query, fmt: 'json', limit: '100' })}`;
    isrcsFromSearch(await get(url, { headers: { 'User-Agent': userAgent, Accept: 'application/json' } }), isrcs);
    await sleep(1100); // MusicBrainz asks for at most one request per second.
  }
  return isrcs;
}

async function recentIsrcs(limit, years) {
  const until = new Date().toISOString().slice(0, 10);
  const since = new Date(Date.now() - years * 365.25 * 86_400_000).toISOString().slice(0, 10);
  const query = `firstreleasedate:[${since} TO ${until}] AND status:official AND isrc:*`;
  const isrcs = new Set();
  for (let offset = 0; isrcs.size < limit; offset += 100) {
    const url = `${musicbrainz}?${new URLSearchParams({ query, fmt: 'json', limit: '100', offset: String(offset) })}`;
    const json = await get(url, { headers: { 'User-Agent': userAgent, Accept: 'application/json' } });
    const before = isrcs.size;
    isrcsFromSearch(json, isrcs);
    if (!json.recordings?.length || isrcs.size === before) break;
    await sleep(1100); // MusicBrainz asks for at most one request per second.
  }
  return [...isrcs].slice(0, limit);
}

async function recentFeatures(apiKey, isrcs) {
  const features = [];
  for (let offset = 0; offset < isrcs.length; offset += 50) {
    const isrcs_ = isrcs.slice(offset, offset + 50);
    const json = await get(`${melodata}/tracks/batch/features`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isrcs: isrcs_ }),
    });
    features.push(...(json?.data?.tracks ?? []).filter((track) => track?.features));
    await sleep(300);
  }
  return features;
}

async function cachedRows() {
  try {
    const catalog = parseCatalog(await readFile(new URL('./public/melodata-features.csv', import.meta.url), 'utf8'));
    return [...catalog.byIsrc].map(([isrc, tag]) => csvRow(isrc, tag));
  } catch (error) {
    if (error.code === 'ENOENT') return []; // First run: nothing cached yet.
    throw error;
  }
}

async function main() {
  const apiKey = process.env.MELODATA_API_KEY;
  if (!apiKey) throw new Error('Set MELODATA_API_KEY before running this script.');
  const limit = Number(process.argv.find((arg) => arg.startsWith('--limit='))?.slice(8)) || 500;
  const years = Number(process.argv.find((arg) => arg.startsWith('--years='))?.slice(8)) || 3;
  if (limit > 1000) throw new Error('Keep --limit at or under 1000 so the free MeloData plan is not exhausted.');

  const prior = await cachedRows();
  const known = new Set(prior.map((row) => row.split(',')[0]));
  const isrcs = [...await popularIsrcs(limit)].filter((isrc) => !known.has(isrc));
  if (isrcs.length < limit) {
    const isrcSet = new Set(isrcs);
    for (const isrc of await recentIsrcs(limit - isrcs.length, years)) {
      if (!isrcSet.has(isrc) && !known.has(isrc)) isrcs.push(isrc);
    }
  }
  console.log(`Found ${isrcs.length} new recordings (${known.size} already cached); looking up features via MeloData…`);
  const tracks = await recentFeatures(apiKey, isrcs);
  const { rows } = featuresToCsv(isrcs, tracks);
  const csv = `${header}\n${[...prior, ...rows].join('\n')}${prior.length + rows.length ? '\n' : ''}`;
  if (!prior.length && !rows.length) throw new Error('MeloData returned no usable features.');
  parseCatalog(csv); // Reject anything the engine could not read.
  await writeFile(new URL('./public/melodata-features.csv', import.meta.url), csv);
  console.log(`Wrote ${prior.length + rows.length} recordings with features (${rows.length} new).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
