# Working on Playlist Sorter

- Run `npm test` after modifying the engine or Spotify adapter. Run `npm start` to check the local browser demo.
- Keep the plan schema and validation aligned. Missing tags must stay unknown; the engine must return the same result for the same ordered input.
- Keep catalog matching and ranking in the browser or caller’s process. Spotify access is read-only. Do not send imported track data or tag catalogs to outside services. A planner may be told the distinct genre labels and which numeric fields the catalog carries, because an unknown label can never match; that is vocabulary only, never tracks.
- Refresh the starter catalog with `node update-catalog.js`; source queries must be independent of imported playlists.
- Build tempo indexes with `build-tempo-index.py` from independently licensed source data. Keep generated `.tempo` files out of Git.
- Build recent-release features with `node update-recent-features.js` from ListenBrainz popularity charts and MusicBrainz searches (both CC0) plus a MeloData key. Keep the generated `melodata-features.csv` out of Git, and keep the source list independent of imported playlists: a shipped catalog must never be assembled from a user's library.
- A caller may look up missing features on demand when it owns the key and the request. Send only recording codes (ISRCs), never titles, artists, playlists or catalogs, and cache the rows so each recording is looked up at most once; the private site keeps that cache in a D1 database. `data-features-endpoint` wires this up.
- Keep credentials, hosted API code, real playlists and restricted catalogs out of this public repository.
- Keep `README.md` current. The separate private site pins a revision of this repository; update that pin and test the site if the shared contract changes.
