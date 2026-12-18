import { createHash, randomBytes } from 'node:crypto';

const accounts = 'https://accounts.spotify.com';
const api = 'https://api.spotify.com';
const idPattern = /^[a-zA-Z0-9]{22}$/;

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function playlistId(value) {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (idPattern.test(input)) return input;
  const uri = /^spotify:playlist:([a-zA-Z0-9]{22})$/.exec(input);
  if (uri) return uri[1];
  try {
    const url = new URL(input);
    if (url.origin !== 'https://open.spotify.com') return null;
    return /^\/(?:intl-[\w-]+\/)?playlist\/([a-zA-Z0-9]{22})\/?$/.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

export function startAuth(clientId, redirectUri) {
  if (typeof clientId !== 'string' || !/^[a-f0-9]{32}$/i.test(clientId)) {
    throw new RequestError(400, 'Enter the 32-character Client ID from your Spotify app settings.');
  }
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const params = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, state, response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    scope: 'playlist-read-private playlist-read-collaborative',
  });
  return { clientId, state, verifier, url: `${accounts}/authorize?${params}` };
}

async function spotifyFetch(url, options, action) {
  let response;
  try {
    response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new RequestError(502, `Could not reach Spotify while ${action}.`);
  }
  if (response.ok) {
    try {
      return await response.json();
    } catch {
      throw new RequestError(502, `Spotify returned an unreadable response while ${action}.`);
    }
  }
  if (response.status === 429) {
    const seconds = Number(response.headers.get('Retry-After'));
    const wait = seconds > 0 ? ` Try again in ${Math.ceil(seconds)} seconds.` : ' Try again later.';
    throw new RequestError(429, `Spotify is limiting requests.${wait}`);
  }
  if (response.status === 403) {
    throw new RequestError(403, `Spotify denied access while ${action}. Check playlist access, your app allowlist, and the app owner's Premium subscription.`);
  }
  throw new RequestError(response.status >= 500 ? 502 : response.status,
    `Spotify returned ${response.status} while ${action}.`);
}

async function updateTokens(session, grant) {
  const token = await spotifyFetch(`${accounts}/api/token`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: session.clientId, ...grant }),
  }, 'signing in');
  if (!token.access_token || !Number.isFinite(token.expires_in) || !(token.refresh_token ?? session.refreshToken)) {
    throw new RequestError(502, 'Spotify returned incomplete sign-in details.');
  }
  session.accessToken = token.access_token;
  session.refreshToken = token.refresh_token ?? session.refreshToken;
  session.expiresAt = Date.now() + token.expires_in * 1000;
}

export async function finishAuth(pending, code, redirectUri) {
  const session = { clientId: pending.clientId };
  await updateTokens(session, {
    grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: pending.verifier,
  });
  return session;
}

async function accessToken(session) {
  if (Date.now() < session.expiresAt - 30_000) return session.accessToken;
  session.refreshing ??= updateTokens(session, {
    grant_type: 'refresh_token', refresh_token: session.refreshToken,
  }).catch((error) => {
    if (error.status === 400 || error.status === 401) {
      throw new RequestError(401, 'Your Spotify session expired. Disconnect and sign in again.');
    }
    throw error;
  }).finally(() => { session.refreshing = null; });
  await session.refreshing;
  return session.accessToken;
}

async function call(session, path, action) {
  const url = new URL(path, api);
  if (url.origin !== api || !url.pathname.startsWith('/v1/')) {
    throw new RequestError(502, 'Spotify returned an invalid page address.');
  }
  return spotifyFetch(url, { headers: { Authorization: `Bearer ${await accessToken(session)}` } }, action);
}

async function* pages(session, path, action, budget) {
  const visited = new Set();
  while (path) {
    if (budget.remaining-- <= 0) {
      throw new RequestError(422, 'This selection is too large for one hosted import. Try fewer playlists or use the local app.');
    }
    if (visited.has(path)) throw new RequestError(502, 'Spotify repeated a page.');
    visited.add(path);
    const result = await call(session, path, action);
    yield* result.items;
    path = result.next;
  }
}

export async function listPlaylists(session, maxPages = Infinity) {
  const playlists = [];
  for await (const item of pages(session, '/v1/me/playlists?limit=50', 'loading playlists', { remaining: maxPages })) {
    if (idPattern.test(item?.id ?? '')) {
      playlists.push({ id: item.id, name: item.name, count: (item.items ?? item.tracks)?.total });
    }
  }
  return playlists;
}

export async function importPlaylists(session, inputs, maxPages = Infinity) {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new RequestError(400, 'Select a playlist or enter a Spotify playlist link.');
  }
  const ids = [...new Set(inputs.map(playlistId))];
  if (ids.includes(null)) throw new RequestError(400, 'One of the Spotify playlist links is invalid.');
  const tracks = new Map();
  const errors = [];
  const budget = { remaining: maxPages };
  let skipped = 0;
  for (const id of ids) {
    const entries = [];
    try {
      for await (const entry of pages(session, `/v1/playlists/${id}/items?limit=100`, 'reading a playlist', budget)) {
        entries.push(entry);
      }
    } catch (error) {
      if (![403, 404].includes(error.status)) throw error;
      errors.push({ id, message: error.message });
      continue;
    }
    for (const entry of entries) {
      const track = entry?.item ?? entry?.track;
      if (entry?.is_local || track?.is_local || track?.is_playable === false || track?.restrictions
        || track?.type !== 'track' || !idPattern.test(track.id ?? '')) {
        skipped++;
        continue;
      }
      if (!tracks.has(track.id)) {
        tracks.set(track.id, {
          id: track.id, title: track.name, artists: track.artists.map((artist) => artist.name),
          isrc: track.external_ids?.isrc ?? '', explicit: track.explicit === true,
        });
      }
    }
  }
  if (errors.length === ids.length) {
    throw new RequestError(403, `Could not read any selected playlist. ${errors[0].message}`);
  }
  return { tracks: [...tracks.values()], skipped, errors };
}
