import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { maxTempoBytes } from './public/tempo.js';
import {
  RequestError, startAuth, finishAuth, listPlaylists, importPlaylists,
} from './spotify.js';

const host = '127.0.0.1:5173';
const origin = `http://${host}`;
const redirectUri = `${origin}/callback`;
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  ['/spotify-logo.png', ['spotify-logo.png', 'image/png']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/organizer.js', ['organizer.js', 'text/javascript; charset=utf-8']],
  ['/plan.js', ['plan.js', 'text/javascript; charset=utf-8']],
  ['/tempo.js', ['tempo.js', 'text/javascript; charset=utf-8']],
  ['/demo.js', ['demo.js', 'text/javascript; charset=utf-8']],
  ['/catalog-example.csv', ['catalog-example.csv', 'text/csv; charset=utf-8']],
  ['/starter-catalog.csv', ['starter-catalog.csv', 'text/csv; charset=utf-8']],
]);
const tempoAsset = await stat(new URL('./public/acousticbrainz.tempo', import.meta.url))
  .catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
if (tempoAsset?.isFile() && tempoAsset.size <= maxTempoBytes) {
  files.set('/acousticbrainz.tempo', ['acousticbrainz.tempo', 'application/octet-stream']);
}
const recentAsset = await stat(new URL('./public/melodata-features.csv', import.meta.url))
  .catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
if (recentAsset?.isFile()) {
  files.set('/melodata-features.csv', ['melodata-features.csv', 'text/csv; charset=utf-8']);
}

// shortcut: one signed-in browser per local process; use real session storage before hosting.
let active;
let pending;

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

function cookie(response, value, maxAge) {
  response.setHeader('Set-Cookie', `playlist-session=${value}; Path=/; HttpOnly; SameSite=Lax${maxAge === undefined ? '' : `; Max-Age=${maxAge}`}`);
}

async function readJson(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new RequestError(415, 'Expected a JSON request.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 512 * 1024) throw new RequestError(413, 'Request is too large.');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // Return a readable error for malformed input.
  }
  throw new RequestError(400, 'Expected a JSON object.');
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");

  try {
    if (request.headers.host !== host || (request.method === 'POST' && request.headers.origin !== origin)) {
      throw new RequestError(403, `Open ${origin} directly to use this app.`);
    }
    const { pathname, searchParams } = new URL(request.url, origin);
    const method = request.method;
    const browser = /(?:^|;\s*)playlist-session=([\w-]+)/.exec(request.headers.cookie ?? '')?.[1];
    const session = active?.browser === browser ? active?.session : null;

    if (method === 'GET' && files.has(pathname)) {
      const [file, type] = files.get(pathname);
      const contents = await readFile(new URL(`./public/${file}`, import.meta.url));
      response.writeHead(200, { 'Content-Type': type });
      if (file === 'index.html' && (files.has('/acousticbrainz.tempo') || files.has('/melodata-features.csv'))) {
        const attrs = `${files.has('/acousticbrainz.tempo') ? ' data-tempo-index="/acousticbrainz.tempo"' : ''}`
          + `${files.has('/melodata-features.csv') ? ' data-recent-features' : ''}`;
        return response.end(contents.toString().replace('<body>', `<body${attrs}>`));
      }
      return response.end(contents);
    }
    if (method === 'GET' && pathname === '/api/status') {
      return json(response, 200, { connected: Boolean(session) });
    }
    if (method === 'POST' && pathname === '/api/connect') {
      const { clientId } = await readJson(request);
      const flow = startAuth(clientId, redirectUri);
      const key = browser ?? randomBytes(32).toString('base64url');
      pending = { ...flow, browser: key, expires: Date.now() + 10 * 60_000 };
      cookie(response, key);
      return json(response, 200, { url: flow.url });
    }
    if (method === 'GET' && pathname === '/callback') {
      const code = searchParams.get('code');
      let result = 'invalid';
      if (pending && pending.browser === browser && pending.state === searchParams.get('state')) {
        const flow = pending;
        pending = null;
        if (flow.expires > Date.now() && searchParams.has('error')) result = 'denied';
        if (flow.expires > Date.now() && code) {
          try {
            const session = await finishAuth(flow, code, redirectUri);
            const key = randomBytes(32).toString('base64url');
            active = { browser: key, session };
            cookie(response, key);
            result = 'connected';
          } catch {
            result = 'failed';
          }
        }
      }
      response.writeHead(303, { Location: `/?spotify=${result}` });
      return response.end();
    }
    if (method === 'POST' && pathname === '/api/disconnect') {
      if (session) active = null;
      if (pending && pending.browser === browser) pending = null;
      cookie(response, '', 0);
      return json(response, 200, { connected: false });
    }
    if (pathname.startsWith('/api/') && !session) {
      throw new RequestError(401, 'Connect Spotify first.');
    }
    if (method === 'GET' && pathname === '/api/playlists') {
      return json(response, 200, await listPlaylists(session));
    }
    if (method === 'POST' && pathname === '/api/import') {
      const { inputs } = await readJson(request);
      return json(response, 200, await importPlaylists(session, inputs));
    }
    throw new RequestError(404, 'Page not found.');
  } catch (error) {
    if (!(error instanceof RequestError)) console.error(error.name);
    json(response, error.status ?? 500, {
      error: error.status ? error.message : 'Something went wrong. Try again or check the local terminal.',
    });
  }
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `${origin} is already in use. Close the other server and try again.`
    : error.message);
  process.exitCode = 1;
});
server.listen(5173, '127.0.0.1', () => console.log(`Playlist Sorter · ${origin}`));
