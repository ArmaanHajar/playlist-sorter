import { numericTags, parseCatalog, reviewName, suggestGroups } from './organizer.js';
import { demoCatalog, demoPlan, demoTracks } from './demo.js';
import { applyPlan, validatePlan } from './plan.js';
import { maxTempoBytes, readTempoIndex } from './tempo.js';

const numericLabels = {
  bpm: 'BPM', energy: 'Energy', danceability: 'Danceability', valence: 'Valence',
  acousticness: 'Acousticness', instrumentalness: 'Instrumentalness', speechiness: 'Speechiness',
};

const $ = (id) => document.getElementById(id);
let connected = false;
let demo = false;
let pending = false;
let loaded = false;
let edited = false;
let imported = [];
let groups = [];
let report = '';
let activePlan = null;
let catalog = null;
let starterCatalog = null;
let tempo = null;
let recent = null;
const emptyCatalog = parseCatalog('artist,genre');
const openGroups = new Set();
const recentCacheKey = 'playlist-sorter-features';

// Recording features come from a static snapshot, a host lookup for the tracks
// the snapshot misses, or the copy this browser already fetched.
function mergeRecent(csv) {
  if (!csv) return false;
  try {
    const { byIsrc } = parseCatalog(csv);
    recent ??= new Map();
    for (const [isrc, tag] of byIsrc) recent.set(isrc, tag);
    return true;
  } catch {
    return false;
  }
}

function storeRecent() {
  if (!recent?.size) return;
  const rows = [...recent].map(([isrc, tag]) => `${isrc},${tag.bpm},${tag.energy},${tag.danceability}`);
  try {
    localStorage.setItem(recentCacheKey, `isrc,bpm,energy,danceability\n${rows.join('\n')}\n`);
  } catch {
    // A full or blocked storage only costs repeat lookups.
  }
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function link(text, url) {
  const anchor = node('a', text);
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noreferrer';
  return anchor;
}

function notify(text, error = false) {
  $('status').textContent = text;
  $('status').hidden = !text;
  $('status').classList.toggle('error', error);
}

async function api(path, data) {
  const response = await fetch(`/api/${path}`, data === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error);
  }
  return result;
}

function renderConnection() {
  $('connection').textContent = connected ? 'Spotify connected' : 'Local session';
  $('connection').classList.toggle('connected', connected);
  $('attribution').hidden = !connected;
  $('signed-out').hidden = connected;
  $('import-form').hidden = !connected;
}

function setPending(value) {
  pending = value;
  for (const element of document.querySelectorAll('.setup button, .setup input, .setup textarea, #draft button, #draft input')) {
    element.disabled = value;
  }
}

export async function action(callback) {
  if (pending) return;
  setPending(true);
  try {
    await callback();
  } catch (error) {
    notify(error.message, true);
  } finally {
    setPending(false);
  }
}

async function loadPlaylists() {
  const library = $('library');
  const selected = new Set(checkedPlaylists());
  try {
    const playlists = await api('playlists');
    if (!playlists.length) {
      library.replaceChildren(node('p', 'No playlists found in this account.', 'small'));
      return;
    }
    const list = node('fieldset', undefined, 'playlist-list');
    list.append(node('legend', 'Your Spotify playlists'));
    const hiddenRows = [];
    for (const playlist of playlists) {
      const row = node('div', undefined, 'library-row');
      const label = node('label', undefined, 'playlist-option');
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.value = playlist.id;
      checkbox.checked = selected.has(playlist.id);
      label.append(checkbox, node('span', playlist.name));
      if (playlist.count != null) label.append(node('small', String(playlist.count)));
      const open = link('↗', `https://open.spotify.com/playlist/${playlist.id}`);
      open.setAttribute('aria-label', `Open ${playlist.name} in Spotify`);
      row.append(label, open);
      if (list.children.length > 12 && !checkbox.checked) {
        row.hidden = true;
        hiddenRows.push(row);
      }
      list.append(row);
    }
    library.replaceChildren(list);
    if (hiddenRows.length) {
      const more = node('button', `Show more playlists (${hiddenRows.length} left)`, 'text-button');
      more.type = 'button';
      more.addEventListener('click', () => {
        const rows = hiddenRows.splice(0, 12);
        for (const row of rows) row.hidden = false;
        rows[0].querySelector('input').focus();
        if (!hiddenRows.length) more.remove();
        else more.textContent = `Show more playlists (${hiddenRows.length} left)`;
      });
      library.append(more);
    }
  } catch (error) {
    library.replaceChildren(node('p', 'Could not list your playlists. You can still try a playlist link.', 'small'));
    throw error;
  }
}

function checkedPlaylists() {
  return [...$('library').querySelectorAll('input:checked')].map((input) => input.value);
}

function draftCanBeReplaced() {
  return !edited || window.confirm('Replace this draft? Your local edits will be cleared.');
}

function newGroup(group) {
  return { ...group, key: crypto.randomUUID(), visible: 50 };
}

function makeDraft(tracks, sample, notes = '', plan = null) {
  const catalogTags = catalog ?? starterCatalog ?? emptyCatalog;
  const tags = sample ? parseCatalog(demoCatalog) : { ...catalogTags, tempo, recent };
  const next = plan ? applyPlan(tracks, tags, plan) : suggestGroups(tracks, tags);
  const tagged = new Set();
  const genreEstimates = new Set();
  const recordingTempo = new Set();
  const recentMatches = new Set();
  for (const group of next) {
    for (const track of group.tracks) {
      if (track.genre || track.mood || Object.keys(numericTags).some((name) => track[name] != null)) tagged.add(track.id);
      if (track.genre && track.source === 'Artist estimate') genreEstimates.add(track.id);
      if (track.bpmSource === 'AcousticBrainz') recordingTempo.add(track.id);
      if (Object.keys(numericTags).some((name) => track[`${name}Source`] === 'MeloData')) recentMatches.add(track.id);
    }
  }
  const coverage = !sample && catalogTags === starterCatalog
    ? `${genreEstimates.size} of ${tracks.length} tracks have artist-based genre estimates.`
    : `${tagged.size} of ${tracks.length} tracks have catalog tags.`;
  const archiveCoverage = !sample && tempo
    ? ` ${recordingTempo.size} of ${tracks.length} have recording-level BPM from AcousticBrainz.` : '';
  const recentCoverage = !sample && recent
    ? ` ${recentMatches.size} of ${tracks.length} have recording-level features from MeloData.` : '';
  $('coverage').textContent = coverage + archiveCoverage + recentCoverage;
  imported = tracks;
  demo = sample;
  loaded = true;
  report = notes;
  edited = false;
  activePlan = plan;
  groups = next.map(newGroup);
  openGroups.clear();
  openGroups.add(groups[0].key);
  renderDraft();
  return tagged.size;
}

function useTempoIndex(buffer) {
  tempo = readTempoIndex(buffer);
  $('tempo-status').textContent = `AcousticBrainz index loaded: ${tempo.count.toLocaleString()} recording codes.`;
}

function renderDraft() {
  $('empty').hidden = loaded;
  $('draft').hidden = !loaded;
  $('source').hidden = !loaded;
  $('coverage').hidden = !loaded;
  $('source').textContent = demo ? 'Demo data' : 'Spotify import';
  if (!loaded) {
    $('summary').textContent = 'Import tracks to start building a draft.';
    $('groups').replaceChildren();
    return;
  }

  const review = groups.find((group) => group.review);
  const count = groups.length - 1;
  const left = review.tracks.length;
  $('summary').textContent = `${imported.length} unique ${imported.length === 1 ? 'track' : 'tracks'}  ·  ${count} ${count === 1 ? 'group' : 'groups'}  ·  ${left} to review${report}`;
  $('groups').replaceChildren(...groups.map(renderGroup));
  setPending(pending);
}

function renderGroup(group) {
  const card = node('section', undefined, 'group');
  card.dataset.groupCard = group.key;
  const details = node('details');
  const list = node('ul', undefined, 'tracks');
  const summary = node('summary');
  const title = node('strong', group.name);
  summary.append(node('span', group.review ? '?' : '♫', 'group-icon'), title,
    node('span', `${group.tracks.length} ${group.tracks.length === 1 ? 'track' : 'tracks'}`, 'count'));
  details.open = openGroups.has(group.key);
  details.append(summary, list);
  const showTracks = () => {
    list.replaceChildren(...group.tracks.slice(0, group.visible).map((track) => renderTrack(group, track)));
    if (!group.tracks.length) list.append(node('li', 'No tracks in this group.', 'small'));
    if (group.visible < group.tracks.length) {
      const more = node('button', `Show more (${group.visible} of ${group.tracks.length})`, 'text-button');
      const item = node('li');
      item.append(more);
      list.append(item);
      more.addEventListener('click', () => {
        const firstNew = group.visible;
        group.visible += 50;
        showTracks();
        const row = list.children[firstNew];
        row.tabIndex = -1;
        row.focus();
      });
    }
    setPending(pending);
  };
  details.addEventListener('toggle', () => {
    if (!details.isConnected) return;
    if (details.open) {
      openGroups.add(group.key);
      if (!list.childElementCount) showTracks();
    } else {
      openGroups.delete(group.key);
    }
  });
  if (details.open) showTracks();
  card.append(details);
  if (!group.review) {
    const controls = node('div', undefined, 'group-controls');
    const name = node('input');
    name.value = group.name;
    name.maxLength = 100;
    name.setAttribute('aria-label', `Rename ${group.name}`);
    name.addEventListener('change', () => {
      if (!uniqueName(name.value, group)) {
        notify('Choose a non-empty name that is different from the other groups.', true);
        name.value = group.name;
        return;
      }
      group.name = name.value.trim();
      title.textContent = group.name;
      edited = true;
      name.setAttribute('aria-label', `Rename ${group.name}`);
      for (const button of card.querySelectorAll('button[data-track-title]')) {
        button.setAttribute('aria-label', `Organize ${button.dataset.trackTitle} from ${group.name}`);
      }
    });
    controls.append(name);
    card.append(controls);
  }
  return card;
}

function renderTrack(group, track) {
  const row = node('li', undefined, 'track');
  row.dataset.track = track.id;
  const info = node('div');
  info.append(demo ? node('strong', track.title) : link(track.title, `https://open.spotify.com/track/${track.id}`),
    node('span', track.artists.join(', '), 'track-artist'));
  if (track.explicit) {
    const explicit = node('span', 'E', 'explicit');
    explicit.setAttribute('aria-label', 'Explicit');
    explicit.title = 'Explicit';
    info.firstChild.after(explicit);
  }
  row.append(info);
  const metadata = [
    track.genre, track.mood,
    ...Object.keys(numericTags).map((name) => {
      const value = track[name];
      if (value == null) return null;
      const source = track[`${name}Source`];
      return `${numericLabels[name] ?? name} ${name === 'bpm' ? value : `${Math.round(value * 100)}%`}${source ? ` (${source})` : ''}`;
    }),
    track.reasons?.length ? `Matched ${track.reasons.join(', ')}` : track.source,
  ].filter(Boolean);
  row.append(node('span', metadata.join(' · '), 'track-tag'));
  if (groups.length > 1) {
    const button = node('button', 'Organize…', 'secondary organize');
    button.type = 'button';
    button.dataset.trackTitle = track.title;
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-label', `Organize ${track.title} from ${group.name}`);
    button.addEventListener('click', () => organizeTrack(group, track));
    row.append(button);
  }
  return row;
}

function organizeTrack(group, track) {
  const dialog = $('organize-dialog');
  const list = $('organize-destinations');
  $('organize-track').textContent = track.title;
  list.replaceChildren();
  const destinations = groups.filter((other) => other !== group && !other.tracks.some(({ id }) => id === track.id));
  if (!destinations.length) list.append(node('li', 'This track is already in every available group.', 'small'));
  for (const destination of destinations) {
    const row = node('li');
    row.append(node('strong', destination.name));
    const actions = node('div', undefined, 'organize-actions');
    for (const action of destination.review || group.review ? ['Move'] : ['Move', 'Also add']) {
      const button = node('button', action, 'secondary');
      button.type = 'button';
      button.setAttribute('aria-label', `${action} to ${destination.name}`);
      button.addEventListener('click', () => {
        destination.tracks.push({ ...track, reasons: [] });
        if (action === 'Move') group.tracks = group.tracks.filter(({ id }) => id !== track.id);
        edited = true;
        dialog.close();
        renderDraft();
        const card = $('groups').querySelector(`[data-group-card="${group.key}"]`);
        const next = card.querySelector(`[data-track="${track.id}"] .organize`) ?? card.querySelector('summary');
        next.focus({ preventScroll: true });
        notify(`${track.title} ${action === 'Move' ? 'moved' : 'added'} to ${destination.name}.`);
      });
      actions.append(button);
    }
    row.append(actions);
    list.append(row);
  }
  dialog.showModal();
  list.scrollTop = 0;
}

function uniqueName(name, except) {
  const value = name.trim().toLowerCase();
  return value && value !== reviewName.toLowerCase()
    && !groups.some((group) => group !== except && group.name.toLowerCase() === value);
}

// The tag labels a plan can actually match. A planner has to be told these,
// because the engine treats an unknown label as no match rather than a guess.
export function catalogVocabulary() {
  const genres = new Set();
  const fields = new Set();
  for (const group of groups) {
    for (const track of group.tracks) {
      if (track.genre) genres.add(track.genre);
      if (track.mood) fields.add('mood');
      for (const name of Object.keys(numericTags)) {
        if (track[name] != null) fields.add(name);
      }
    }
  }
  return { genres: [...genres].sort().slice(0, 40), fields: [...fields] };
}

export function previewPlan(plan) {
  validatePlan(plan);
  if (!loaded) throw new Error('Import tracks or start the demo before applying a plan.');
  if (!draftCanBeReplaced()) return;
  makeDraft(imported, demo, report, plan);
  const matched = imported.length - groups.at(-1).tracks.length;
  notify(matched ? `Plan applied to ${matched} of ${imported.length} tracks.`
    : 'No tracks matched this plan. Try different rules or a catalog with more tags.');
  $('review-title').focus();
}

$('connect-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!draftCanBeReplaced()) return;
  action(async () => {
    const clientId = $('client-id').value.trim();
    const { url } = await api('connect', { clientId });
    localStorage.setItem('playlist-sorter-client-id', clientId);
    window.location.assign(url);
  });
});

$('reload').addEventListener('click', () => action(async () => {
  notify('Loading your Spotify playlists…');
  await loadPlaylists();
  notify('');
}));

$('import-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!draftCanBeReplaced()) return;
  action(async () => {
    const links = $('playlist-links').value.split('\n').map((line) => line.trim()).filter(Boolean);
    notify('Reading your selected playlists…');
    const result = await api('import', { inputs: [...checkedPlaylists(), ...links] });
    let catalogUnavailable = false;
    if (result.tracks.length && !catalog && !starterCatalog) {
      notify('Loading the starter genre catalog…');
      try {
        const response = await fetch('/starter-catalog.csv');
        if (!response.ok) throw new Error('Starter catalog unavailable.');
        const tags = parseCatalog(await response.text());
        if (!tags.byArtist.size) throw new Error('Starter catalog is empty.');
        starterCatalog = tags;
      } catch {
        catalogUnavailable = true;
      }
    }
    const tempoPath = document.body.dataset.tempoIndex;
    if (!tempo && tempoPath && result.tracks.some(({ isrc }) => isrc)) {
      notify('Loading recording-level BPM…');
      try {
        const response = await fetch(tempoPath);
        if (!response.ok) throw new Error('Tempo index unavailable.');
        const data = tempoPath.endsWith('.gz')
          ? new Response(response.body.pipeThrough(new DecompressionStream('gzip')))
          : response;
        useTempoIndex(await data.arrayBuffer());
      } catch {
        $('tempo-status').textContent = 'Could not load the installed AcousticBrainz index.';
      }
    }
    let recentUnavailable = false;
    const isrcs = [...new Set(result.tracks.map(({ isrc }) => isrc).filter(Boolean))];
    if (isrcs.length) {
      try {
        mergeRecent(localStorage.getItem(recentCacheKey));
      } catch {
        // Ignore unreadable storage and look the codes up again.
      }
      if (document.body.hasAttribute('data-recent-features')) {
        try {
          const response = await fetch('/melodata-features.csv');
          if (!response.ok) throw new Error('Recent recording features unavailable.');
          if (!mergeRecent(await response.text())) throw new Error('Recent recording features unreadable.');
        } catch {
          recentUnavailable = true;
        }
      }
      const endpoint = document.body.dataset.featuresEndpoint;
      const missing = isrcs.filter((isrc) => !recent?.has(isrc));
      if (endpoint && missing.length) {
        try {
          for (let offset = 0; offset < missing.length; offset += 200) {
            const response = await fetch(endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ isrcs: missing.slice(offset, offset + 200) }),
            });
            if (!response.ok) {
              const detail = await response.json().catch(() => null);
              throw new Error(detail?.error ?? `Recording features unavailable (HTTP ${response.status}).`);
            }
            if (!mergeRecent(await response.text())) throw new Error('Recording features unreadable.');
          }
          storeRecent();
        } catch (error) {
          recentUnavailable = error.message || true;
        }
      }
    }
    const notes = result.skipped ? `  ·  ${result.skipped} unavailable or non-song entries skipped` : '';
    const tagged = makeDraft(result.tracks, false, notes);
    if (result.errors.length) {
      const examples = result.errors.slice(0, 3).map(({ id }) => id).join(', ');
      notify(`Could not read ${result.errors.length} selected playlist(s): ${examples}. Check that you can open them in Spotify.`, true);
    } else if (catalogUnavailable) {
      notify('Tracks imported, but the starter catalog could not load. Try importing again or load your own CSV.', true);
    } else if (recentUnavailable) {
      notify(`Tracks imported, but some MeloData features could not load (${recentUnavailable}). Try importing again.`, true);
    } else if (!result.tracks.length) {
      notify('No playable songs were found.');
    } else if (!tagged) {
      notify('Tracks imported, but none matched the catalog. Load your own CSV or organize the draft by hand.');
    } else {
      notify('Tracks imported. Review the draft or apply a plan.');
    }
    $('review-title').focus();
  });
});

$('disconnect').addEventListener('click', () => {
  if (!demo && !draftCanBeReplaced()) return;
  action(async () => {
    await api('disconnect', {});
    connected = false;
    $('library').replaceChildren();
    $('playlist-links').value = '';
    if (!demo) {
      imported = [];
      groups = [];
      loaded = false;
      edited = false;
      openGroups.clear();
    }
    renderConnection();
    renderDraft();
    notify('Spotify disconnected on this machine.');
  });
});

$('demo').addEventListener('click', () => {
  if (pending || !draftCanBeReplaced()) return;
  makeDraft(demoTracks, true);
  notify('Sample tracks loaded. Demo groups can be edited here.');
});

$('catalog').addEventListener('change', () => {
  const file = $('catalog').files[0];
  if (!file || (loaded && !demo && !draftCanBeReplaced())) {
    $('catalog').value = '';
    return;
  }
  action(async () => {
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('Choose a CSV smaller than 10 MB.');
      const next = parseCatalog(await file.text());
      const count = next.byIsrc.size + next.byTitleArtist.size + next.byArtist.size;
      if (!count) throw new Error('That CSV contains no tag entries.');
      catalog = next;
      $('catalog-status').textContent = `${count} entries loaded from ${file.name}.`;
      if (loaded && !demo) makeDraft(imported, false, report, activePlan);
      notify(demo ? 'Catalog loaded for your next Spotify import. The demo uses sample tags.' : 'Tag catalog loaded.');
    } finally {
      $('catalog').value = '';
    }
  });
});

$('tempo-index').addEventListener('change', () => {
  const file = $('tempo-index').files[0];
  $('tempo-index').value = '';
  if (!file || (loaded && !demo && !draftCanBeReplaced())) return;
  action(async () => {
    if (file.size > maxTempoBytes) throw new Error('Choose a tempo index under 128 MB.');
    useTempoIndex(await file.arrayBuffer());
    if (loaded && !demo) makeDraft(imported, false, report, activePlan);
    notify(demo ? 'Tempo index ready for your next Spotify import.' : 'AcousticBrainz tempo index loaded.');
  });
});

$('add-group').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('group-name');
  if (!uniqueName(input.value)) {
    notify('Choose a non-empty name that is different from the other groups.', true);
    return;
  }
  groups.splice(groups.length - 1, 0, newGroup({ name: input.value.trim(), tracks: [] }));
  edited = true;
  input.value = '';
  renderDraft();
  notify('Group added. Use a track’s Organize button to move it there.');
});

$('plan').value = JSON.stringify(demoPlan, null, 2);
$('plan-form').addEventListener('submit', (event) => {
  event.preventDefault();
  action(() => {
    let plan;
    try {
      plan = JSON.parse($('plan').value);
    } catch {
      throw new Error('The plan is not valid JSON.');
    }
    previewPlan(plan);
  });
});

action(async () => {
  if (document.body.hasAttribute('data-tempo-index')) {
    $('tempo-status').textContent = 'The AcousticBrainz index loads on Spotify import.';
  }
  $('client-id').value = localStorage.getItem('playlist-sorter-client-id') ?? '';
  const result = new URLSearchParams(location.search).get('spotify');
  if (result) history.replaceState({}, '', '/');
  const messages = {
    invalid: 'Spotify sign-in could not be verified. Reconnect from this browser.',
    denied: 'Spotify connection was cancelled.',
    failed: 'Spotify sign-in failed. Check the Client ID and registered redirect URI, then try again.',
  };
  ({ connected } = await api('status'));
  renderConnection();
  if (messages[result]) notify(messages[result], true);
  if (connected) await loadPlaylists();
});
