# Playlist Sorter

Turn a pile of tracks into playlists with a point of view. Playlist Sorter is an open-source playlist planning engine and local browser workbench: describe what you want as a small JSON plan, then rank independently tagged songs into editable playlist drafts. Spotify is an optional, read-only source of tracks.

[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Node.js 22+](https://img.shields.io/badge/node-%E2%89%A522-brightgreen)](https://nodejs.org/)
[![no dependencies](https://img.shields.io/badge/dependencies-none-success)](#try-the-local-demo)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-ffdd00)](https://buymeacoffee.com/armaanhajar)

**Jump to:** [What you can do](#what-you-can-do) · [Try the local demo](#try-the-local-demo) · [Use your Spotify playlists](#use-your-spotify-playlists) · [Catalogs and plans](#catalogs-and-plans) · [Use the engine](#use-the-engine-in-your-project) · [Development](#development) · [Support](#support)

## What you can do

- **Describe, don't tag.** Write rules like "mellow, under 110 BPM" as JSON and let the engine rank the matches.
- **Everything runs locally.** Matching and ranking happen in your browser; imported tracks and catalogs are never uploaded.
- **Bring your own tags, or use the starter catalog.** The bundled Wikidata catalog gives artist-level genres; your own CSV can add moods, BPM and energy.
- **Optional audio features.** Add recording-level BPM from AcousticBrainz, plus recent-release BPM, energy and danceability from MeloData.
- **Spotify is optional and read-only.** Import playlists, or start instantly with the built-in sample crate. Nothing is created or edited on your account.
- **MIT-licensed.** Fork it, strip it down, or copy the parts you need.

## Try the local demo

1. Install [Node.js 22 or newer](https://nodejs.org/) and download or clone this repository.
2. In the project folder, run `npm start`. There are no dependencies to install.
3. Open **<http://127.0.0.1:5173>** and click **Try the demo**.
4. Open **Use a playlist plan (JSON)** and click **Apply plan**. The example makes a late-night group and a workout group from the same set of fictional songs. Edit the rules, or use a track's **Organize** button to move it or add it to another group.

Drafts are previews in the current tab. They disappear when the tab is refreshed or closed. Stop the server with `Ctrl+C`.

## Use your Spotify playlists

1. Create a Web API app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard). The app owner needs Spotify Premium and the account must be allowed to use the app under [Spotify's access rules](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers).
2. Register this exact redirect URI: `http://127.0.0.1:5173/callback`.
3. Open **Connect Spotify** and paste the app's Client ID. There is no client secret to enter.
4. Select playlists or paste links and import them. The starter catalog suggests genre groups and shows how many tracks it could tag. To use your own tags instead, open **Use your own tag catalog (CSV)**. The importer deduplicates Spotify track IDs and skips episodes, unavailable tracks, and local files.

Spotify tokens for the local app stay in the server's memory; the browser remembers only the Client ID. Disconnect in the UI or revoke authorization in [Spotify account settings](https://www.spotify.com/account/apps/). Neither the engine nor the local app creates or edits Spotify playlists.

## Catalogs and plans

The bundled [starter catalog](public/starter-catalog.csv) uses English and language-neutral artist labels and genre statements from [Wikidata structured data (CC0)](https://www.wikidata.org/wiki/Wikidata:Licensing). It assigns a single genre from a fixed list per artist and skips ambiguous names found in the source query. Treat these as artist-level estimates; artists may span genres, and individual recordings may differ. Unmatched tracks stay in **Needs review**. The starter file supplies no mood, BPM, or energy.

The browser downloads the same static catalog for everyone and matches it locally; no Spotify titles, artist names, or identifiers are sent to Wikidata or a model. Your own CSV replaces the starter catalog for the current tab. The [example CSV](public/catalog-example.csv) is fictional; use data you own or are licensed to use.

### Recording-level BPM

Download [`acousticbrainz.tempo`](https://github.com/ArmaanHajar/playlist-sorter/releases/download/tempo-2022/acousticbrainz.tempo) and open it under **Recording-level tempo**, or put it in `public/` before running `npm start` to load it automatically on import. The index is independent of your playlists. The browser matches by exact recording ISRC, shows separate BPM coverage, and uses those values in BPM rules. A BPM supplied by your own CSV takes precedence.

The index uses [Foldlight's CC0 tempo table](https://github.com/sanjitkmisra/foldlight-tempo-data), which takes the median BPM from [AcousticBrainz's June 2022 rhythm dump](https://acousticbrainz.org/download) and joins it to ISRCs from [MusicBrainz core data](https://metabrainz.org/datasets/musicbrainz). BPM is an estimate; newer recordings and older recordings missing from the archive remain unknown unless another catalog supplies values. No manual tagging is required to use available matches.

### Recent-release BPM, energy and danceability

AcousticBrainz stopped collecting data in 2022, so recent releases have no archive values. To fill that gap, put a recording-level features file in `public/melodata-features.csv` before running `npm start`, or load it from the browser. The browser matches by exact recording ISRC and adds BPM, energy and danceability where the archive or your CSV has nothing. The file is not bundled because it depends on a third-party key; build it with:

```
MELODATA_API_KEY=... node update-recent-features.js --limit 500
```

The generator takes recording IDs from [ListenBrainz popularity charts](https://listenbrainz.org/) (most-listened recent recordings across this year, this month and all time) and [MusicBrainz search](https://musicbrainz.org/doc/MusicBrainz_API/Search) for recent releases, then maps them to ISRCs through MusicBrainz. All three are MetaBrainz projects released under CC0, and no playlist input is ever used. It looks the ISRCs up in the [MeloData API](https://melodata.voltenworks.com/docs), which measures audio previews. Energy is a loudness-derived proxy rather than Spotify's trained value, and the free plan covers 1,000 lookups per month, so keep `--limit` at or under 1000. Tracks MeloData has not analyzed come back queued rather than failed and are not billed, so re-running later fills them in. Cache the result locally and do not redistribute it as a data service. Per field, precedence is your own CSV, then MeloData, then the AcousticBrainz tempo index.

### Rule and catalog formats

- A row matches by ISRC, exact title and artist, or artist alone, in that order. Text matching is case-insensitive. Artist-only rows are estimates and may carry `genre` and `mood`, though not BPM, energy or danceability. Tags for a given track come from one matched row.
- `genre` and `mood` are text labels. `bpm` ranges from 1 to 400; `energy`, `danceability`, `valence`, `acousticness`, `instrumentalness` and `speechiness` range from 0 to 1. Empty cells are unknown, including when a plan asks for a numeric maximum.
- Plans support up to 15 playlists, each with a unique name, a track limit of 1–1,000, and 1–8 rules weighted 1–5. All required rules must match; preferences then rank eligible tracks. Text rules use `equals`; preferred labels on one field are alternatives. Numeric rules also support `atLeast` and `atMost`. Opposite bounds form one inclusive range. Rule values are strings, including numbers.
- With only preferences, a single field can stand alone. When combining fields, a track needs at least two matching fields and half the possible weight. A known tempo or other measurement outside a two-sided range, or a conflicting recording-level genre, rules it out. Artist genre estimates count for half weight and cannot veto a recording.
- Each field scores once, using its highest matching weight. The engine compares the fraction of possible points across all playlists before filling slots. More matching fields break ties, then plan and input order. With `allowOverlap: false`, each track goes to its best available match. Unassigned tracks stay in **Needs review**.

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

## Use the engine in your project

The public engine exports `planSchema`, `validatePlan` and `applyPlan(tracks, catalog, plan)` from [`public/plan.js`](public/plan.js). Use `parseCatalog(csv)` from [`public/organizer.js`](public/organizer.js). Track objects have a unique `id`, a `title`, an `artists` array, and optionally an `isrc`. Results include ranked groups, per-track match reasons, and the review group. The hosted AI integration is separate; this engine works without any model or credentials.

## Development

Run `npm test`. To refresh the starter data, run `node update-catalog.js`. The generator queries a fixed set of genres using the [Wikidata Query Service](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service) and takes no playlist input. To refresh the recent-release features, run `node update-recent-features.js`; it reads recording IDs from ListenBrainz and MusicBrainz and requires a MeloData key in `MELODATA_API_KEY`, and takes no playlist input. Keep generated `public/melodata-features.csv` and `public/acousticbrainz.tempo` out of Git.

To rebuild the tempo index, download the [pinned Foldlight archive](https://codeload.github.com/sanjitkmisra/foldlight-tempo-data/tar.gz/d219c554a564f389b738d079ffc72c213719a5ec) as `foldlight-tempo.tar.gz`, then run `python3 build-tempo-index.py foldlight-tempo.tar.gz public/acousticbrainz.tempo`. The generator reads the static shards without extracting them and takes no playlist input.

## Support

Playlist Sorter is free and [MIT-licensed](LICENSE) — copy it, edit it, ship it. If it saves you time, you can [buy me a coffee](https://buymeacoffee.com/armaanhajar). ☕

Spotify branding is used for attribution and remains subject to Spotify's brand rules.
