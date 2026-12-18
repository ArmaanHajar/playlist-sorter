import { writeFile } from 'node:fs/promises';
import { parseCatalog } from './public/organizer.js';

// Prefer specific styles to broad styles when Wikidata lists more than one genre.
const genres = [
  ['Alternative R&B', 'Q7118426'], ['Neo soul', 'Q268253'],
  ['R&B', 'Q850412 Q45981'], ['Hip hop', 'Q11401 Q2913982 Q876171 Q429264 Q2572585 Q30638997 Q438503 Q141459 Q469630'],
  ['Soul', 'Q131272 Q105334717'],
  ['Deep house', 'Q874038'], ['House', 'Q20502'], ['Techno', 'Q170611'],
  ['Drum and bass', 'Q188994'], ['Downtempo', 'Q251192'], ['Ambient', 'Q193207'],
  ['Reggaeton', 'Q202930'], ['Latin pop', 'Q547137'], ['K-pop', 'Q213665'],
  ['Reggae', 'Q9794'], ['Metal', 'Q105789'], ['Indie rock', 'Q183504'],
  ['Alternative rock', 'Q11366'], ['Rock', 'Q11399 Q484641'], ['Jazz', 'Q8341'],
  ['Blues', 'Q9759'], ['Funk', 'Q164444'], ['Disco', 'Q58339'],
  ['Country', 'Q83440'], ['Folk', 'Q43343'], ['Classical', 'Q9730'],
  ['Indie pop', 'Q842324'], ['Electropop', 'Q188450 Q1298934'],
  ['Art pop', 'Q25094849'],
  ['Electronic', 'Q851213 Q9778'], ['Pop', 'Q37073'],
];
const tags = new Map(genres.flatMap(([label, ids], rank) =>
  ids.split(' ').map((id) => [id, { label, rank }])));
const ids = [...tags.keys()];
const artists = new Map();

for (let offset = 0; offset < ids.length; offset += 10) {
  const values = ids.slice(offset, offset + 10).map((id) => `wd:${id}`).join(' ');
  const query = `
    PREFIX wd: <http://www.wikidata.org/entity/>
    PREFIX wdt: <http://www.wikidata.org/prop/direct/>
    PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
    SELECT DISTINCT ?artist ?name ?genre WHERE {
      VALUES ?genre { ${values} }
      ?artist wdt:P136 ?genre ; wdt:P434 ?musicbrainz ; rdfs:label ?name .
      FILTER(LANG(?name) IN ("en", "mul"))
      BIND(STRLANG(STR(?name), "en") AS ?englishName)
      BIND(STRLANG(STR(?name), "mul") AS ?multilingualName)
      FILTER NOT EXISTS {
        { ?other rdfs:label ?englishName } UNION { ?other rdfs:label ?multilingualName }
        ?other wdt:P434 ?otherMusicbrainz .
        FILTER(?other != ?artist)
      }
    }`;
  const response = await fetch(`https://query-next.wikidata.org/sparql?${new URLSearchParams({ query })}`, {
    headers: {
      Accept: 'application/sparql-results+json',
      'User-Agent': 'Playlist-Sorter-Catalog/0.2 (https://github.com/ArmaanHajar/playlist-sorter)',
    },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`Wikidata query failed: HTTP ${response.status}`);
  const { results } = await response.json();
  for (const { artist, name, genre } of results.bindings) {
    const label = name.value.trim();
    if (!label) continue;
    const key = label.toLowerCase();
    const tag = tags.get(genre.value.split('/').at(-1));
    const existing = artists.get(key);
    if (!existing) artists.set(key, { id: artist.value, name: label, tag });
    else if (existing.id !== artist.value) existing.ambiguous = true;
    else if (tag.rank < existing.tag.rank) existing.tag = tag;
  }
}

const escape = (text) => `"${text.replaceAll('"', '""')}"`;
const rows = [...artists.keys()].sort().map((key) => artists.get(key))
  .filter((artist) => !artist.ambiguous)
  .map(({ name, tag }) => `${escape(name)},${escape(tag.label)}`);
const csv = `artist,genre\n${rows.join('\n')}\n`;
const { byArtist } = parseCatalog(csv);
if (byArtist.size < 1_000 || Buffer.byteLength(csv) > 10 * 1024 * 1024) {
  throw new Error(`Unexpected starter catalog size: ${byArtist.size} artists`);
}
await writeFile(new URL('./public/starter-catalog.csv', import.meta.url), csv);
console.log(`Wrote ${byArtist.size} artist genre estimates.`);
