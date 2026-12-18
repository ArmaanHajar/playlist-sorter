export const reviewName = 'Needs review';

function csvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i <= input.length; i++) {
    const char = input[i] ?? '\n';
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        afterQuote = true;
      } else {
        field += char;
      }
    } else if (char === ',' || char === '\n') {
      row.push(field.trim());
      field = '';
      afterQuote = false;
      if (char === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (char === '"' && !field && !afterQuote) {
      quoted = true;
    } else if (afterQuote || char === '"') {
      throw new Error('Check the CSV quoting. Double any quote inside a quoted field.');
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('The CSV contains an unclosed quoted field.');
  return rows;
}

const normalize = (value) => value.toLowerCase();
const normalizeIsrc = (value) => value.replaceAll('-', '').toUpperCase();

export function parseCatalog(text) {
  const [header = [], ...rows] = csvRows(text);
  const columns = header.map(normalize);
  if (!['genre', 'mood', 'bpm', 'energy', 'danceability'].some((column) => columns.includes(column))
    || (!columns.includes('isrc') && !columns.includes('artist'))) {
    throw new Error('Use a CSV with isrc or artist and at least one of genre, mood, bpm, energy or danceability.');
  }
  const byIsrc = new Map();
  const byTitleArtist = new Map();
  const byArtist = new Map();
  const positions = new Map(columns.map((column, index) => [column, index]));
  if (positions.size !== columns.length) throw new Error('Use each CSV column name only once.');
  const value = (row, column) => row[positions.get(column)] ?? '';
  for (const [index, row] of rows.entries()) {
    const isrc = normalizeIsrc(value(row, 'isrc'));
    const artist = normalize(value(row, 'artist'));
    const title = normalize(value(row, 'title'));
    const genre = value(row, 'genre');
    const mood = value(row, 'mood');
    const bpmText = value(row, 'bpm');
    const energyText = value(row, 'energy');
    const danceabilityText = value(row, 'danceability');
    const bpm = bpmText ? Number(bpmText) : null;
    const energy = energyText ? Number(energyText) : null;
    const danceability = danceabilityText ? Number(danceabilityText) : null;
    const recording = isrc || title;
    if (row.length !== header.length || (!isrc && !artist) || (title && !isrc && !artist)
      || (isrc && !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) || (!genre && !mood && !bpmText && !energyText && !danceabilityText)
      || genre.length > 100 || normalize(genre) === normalize(reviewName)
      || mood.length > 60 || (bpmText && (!recording || !Number.isFinite(bpm) || bpm < 1 || bpm > 400))
      || (energyText && (!recording || !Number.isFinite(energy) || energy < 0 || energy > 1))
      || (danceabilityText && (!recording || !Number.isFinite(danceability) || danceability < 0 || danceability > 1))) {
      throw new Error(`CSV data row ${index + 1}: use an ISRC or artist and at least one tag; BPM, energy and danceability need a recording.`);
    }
    const map = isrc ? byIsrc : title ? byTitleArtist : byArtist;
    const key = isrc || (title ? JSON.stringify([title, artist]) : artist);
    if (map.has(key)) throw new Error(`CSV data row ${index + 1}: duplicate catalog entry.`);
    map.set(key, { genre, mood, bpm, energy, danceability, source: isrc ? 'Recording match' : title ? 'Title and artist match' : 'Artist estimate' });
  }
  return { byIsrc, byTitleArtist, byArtist };
}

export function matchTracks(tracks, catalog) {
  return tracks.map((track) => {
    const title = normalize(track.title ?? '');
    const artists = track.artists.map(normalize);
    const isrc = normalizeIsrc(track.isrc ?? '');
    const tag = catalog.byIsrc.get(isrc)
      ?? artists.map((artist) => catalog.byTitleArtist.get(JSON.stringify([title, artist]))).find(Boolean)
      ?? artists.map((artist) => catalog.byArtist.get(artist)).find(Boolean);
    const recent = catalog.recent?.get(isrc);
    const bpm = tag?.bpm ?? recent?.bpm ?? catalog.tempo?.bpm(isrc) ?? null;
    const bpmSource = tag?.bpm != null || bpm === null ? '' : recent?.bpm != null ? 'MeloData' : 'AcousticBrainz';
    const energySource = tag?.energy == null && recent?.energy != null ? 'MeloData' : '';
    const danceabilitySource = tag?.danceability == null && recent?.danceability != null ? 'MeloData' : '';
    return {
      ...track,
      genre: tag?.genre ?? '',
      mood: tag?.mood ?? '',
      energy: tag?.energy ?? recent?.energy ?? null,
      danceability: tag?.danceability ?? recent?.danceability ?? null,
      source: tag?.source ?? (bpmSource || energySource || danceabilitySource ? '' : 'No catalog match'),
      bpm,
      bpmSource,
      energySource,
      danceabilitySource,
    };
  });
}

export function suggestGroups(tracks, catalog) {
  const groups = new Map();
  const review = { name: reviewName, tracks: [], review: true };
  for (const track of matchTracks(tracks, catalog)) {
    if (!track.genre) {
      review.tracks.push(track);
      continue;
    }
    const key = normalize(track.genre);
    if (!groups.has(key)) groups.set(key, { name: track.genre, tracks: [] });
    groups.get(key).tracks.push(track);
  }
  return [...groups.values()].sort((a, b) => b.tracks.length - a.tracks.length
    || a.name.localeCompare(b.name)).concat(review);
}
