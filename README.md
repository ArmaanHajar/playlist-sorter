# Playlist Sorter

An open-source playlist planning engine and local browser workbench. Describe track criteria as a small JSON plan, then rank independently tagged songs to build editable playlist drafts. Spotify is an optional, read-only source of tracks.

## Try the local demo

1. Install [Node.js 22 or newer](https://nodejs.org/) and download or clone this repository.
2. In the project folder, run `npm start`. There are no dependencies to install.
3. Open **<http://127.0.0.1:5173>** and click **Try the demo**.
4. Open **Use a playlist plan (JSON)** and click **Apply plan**. The example makes a late-night group and a workout group from the same set of fictional songs. Edit the rules, or use a track’s **Organize** button to move it or add it to another group.

Drafts are previews in the current tab. They disappear when the tab is refreshed or closed. Stop the server with `Ctrl+C`.

## Read your Spotify playlists

1. Create a Web API app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard). The app owner needs Spotify Premium and the account must be allowed to use the app under [Spotify’s access rules](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers).
2. Register this exact redirect URI: `http://127.0.0.1:5173/callback`.
3. Open **Connect Spotify** and paste the app’s Client ID. There is no client secret to enter.
4. Select playlists or paste links and import them. The starter catalog suggests genre groups and shows how many tracks it could tag. To use your own tags instead, open **Use your own tag catalog (CSV)**. The importer deduplicates Spotify track IDs and skips episodes, unavailable tracks, and local files.

Spotify tokens for the local app stay in the server’s memory; the browser remembers only the Client ID. Disconnect in the UI or revoke authorization in [Spotify account settings](https://www.spotify.com/account/apps/). Neither the engine nor the local app creates or edits Spotify playlists.

## Catalogs and plans

The bundled [starter catalog](public/starter-catalog.csv) uses English and language-neutral artist labels and genre statements from [Wikidata structured data (CC0)](https://www.wikidata.org/wiki/Wikidata:Licensing). It assigns a single genre from a fixed list per artist and skips ambiguous names found in the source query. Treat these as artist-level estimates; artists may span genres, and individual recordings may differ. Unmatched tracks stay in **Needs review**. The starter file supplies no mood, BPM, or energy.

The browser downloads the same static catalog for everyone and matches it locally; no Spotify titles, artist names, or identifiers are sent to Wikidata or a model. Your own CSV replaces the starter catalog for the current tab. The [example CSV](public/catalog-example.csv) is fictional; use data you own or are licensed to use.

### Recording-level BPM

Download [`acousticbrainz.tempo`](https://github.com/ArmaanHajar/playlist-sorter/releases/download/tempo-2022/acousticbrainz.tempo) and open it under **Recording-level tempo**, or put it in `public/` before running `npm start` to load it automatically on import. The index is independent of your playlists. The browser matches by exact recording ISRC, shows separate BPM coverage, and uses those values in BPM rules. A BPM supplied by your own CSV takes precedence.

The index combines [AcousticBrainz's June 2022 rhythm dump](https://acousticbrainz.org/download) with the ISRC-to-recording mapping from [MusicBrainz core data](https://metabrainz.org/datasets/musicbrainz) (both CC0). Ambiguous ISRCs are omitted. BPM is an estimate; newer recordings and older recordings missing from the archive remain unknown unless another catalog supplies values. No manual tagging is required to use available matches.

### Rule and catalog formats

- A row matches by ISRC, exact title and artist, or artist alone, in that order. Text matching is case-insensitive. Artist-only rows are estimates and may carry `genre` and `mood`, though not BPM or energy. Tags for a given track come from one matched row.
- `genre` and `mood` are text labels. `bpm` ranges from 1 to 400; `energy` is a number from 0 to 1. Empty cells are unknown, including when a plan asks for a numeric maximum.
- Plans support up to 15 playlists, each with a unique name, a track limit of 1–1,000, and 1–8 rules. A rule is either required or preferred, and has a weight from 1 to 5. Required rules must all match; eligible tracks with at least one matching rule are ranked by total matched weight. Input order breaks ties.
- Text rules use `equals`; numeric rules also support `atLeast` and `atMost`. Rule values are strings, including numbers. If `allowOverlap` is false, earlier playlists get first pick. Tracks that are unassigned stay in **Needs review**.

```json
{
  "allowOverlap": false,
  "playlists": [{
    "name": "Late-night drive",
    "limit": 50,
    "rules": [
      { "field": "mood", "operator": "equals", "value": "mellow", "required": true, "weight": 1 },
      { "field": "bpm", "operator": "atMost", "value": "110", "required": false, "weight": 2 }
    ]
  }]
}
```

The public engine exports `planSchema`, `validatePlan` and `applyPlan(tracks, catalog, plan)` from [`public/plan.js`](public/plan.js). Use `parseCatalog(csv)` from [`public/organizer.js`](public/organizer.js). Track objects have a unique `id`, a `title`, an `artists` array, and optionally an `isrc`. Results include ranked groups, per-track match reasons, and the review group. The hosted AI integration is separate; this engine works without any model or credentials.

## Development

Run `npm test`. To refresh the starter data, run `node update-catalog.js`. The generator queries a fixed set of genres using the [Wikidata Query Service](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service) and takes no playlist input. The code uses the [MIT license](LICENSE); Spotify branding is used for attribution and remains subject to Spotify’s brand rules.

To rebuild the tempo index, export `isrc.isrc AS isrc, recording.gid AS mbid` from MusicBrainz core using `JOIN recording ON recording.id = isrc.recording`, with CSV headers `isrc,mbid`. The first published build uses the [December 16, 2026 MusicBrainz snapshot](https://huggingface.co/datasets/tompipe/musicbrainz/tree/bca4ae7021dba7ffb5d02a43b16c99919d260bfb). Download the June 23, 2022 `rhythm.tar.zst` archive from the AcousticBrainz feature dumps, then run `python3.14 build-tempo-index.py isrc-mapping.csv rhythm.tar.zst public/acousticbrainz.tempo`. The generator uses only the two archives and needs temporary disk space beside the output.
