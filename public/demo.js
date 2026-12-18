// Fictional tracks and tags so the preview works without any network services.
const rows = [
  ['Sun Room', 'Day Velvet', 'Indie pop', 102],
  ['Paper Planets', 'North Dusk', 'Indie pop', 114],
  ['Tidepool', 'Day Velvet', 'Indie pop', 108],
  ['Porcelain', 'Moss Theory', 'Indie pop', null],
  ['After the Signal', 'Slow Relay', 'Downtempo', 88],
  ['Half Awake', 'Amber Window', 'Downtempo', 92],
  ['Blue Hour', 'Slow Relay', 'Downtempo', 84],
  ['Static Bloom', 'Night Voltage', 'Deep house', 122],
  ['Parking Lot Disco', 'Soft Circuit', 'Deep house', 124],
  ['Cloud Atlas', 'Night Voltage', 'Deep house', 121],
  ['Sunday Sketch', 'Cedar Quartet', 'Jazz', null],
  ['Loose Ends', 'Cedar Quartet', 'Jazz', null],
  ['Antenna Test (Live)', 'Northbound Static', '', null],
  ['Unknown Station', 'Field Notes', '', null],
];

export const demoTracks = rows.map(([title, artist], index) => ({
  id: `demo-${index}`, title, artists: [artist], isrc: `ZZZZZ260${String(index).padStart(4, '0')}`,
}));

const moods = { 'Indie pop': 'bright', 'Downtempo': 'mellow', 'Deep house': 'driving', 'Jazz': 'mellow' };
export const demoCatalog = `isrc,artist,genre,bpm,mood,energy\n${rows.flatMap(([, , genre, bpm], index) =>
  genre ? [`${demoTracks[index].isrc},,${genre},${bpm ?? ''},${moods[genre]},${bpm ? (bpm - 60) / 75 : ''}`] : []).join('\n')}`;

export const demoPlan = {
  allowOverlap: false,
  playlists: [
    {
      name: 'Late-night drive', limit: 4,
      rules: [{ field: 'mood', operator: 'equals', value: 'mellow', required: true, weight: 1 }],
    },
    {
      name: 'Gym tempo', limit: 3,
      rules: [{ field: 'bpm', operator: 'atLeast', value: '120', required: true, weight: 1 }],
    },
  ],
};
