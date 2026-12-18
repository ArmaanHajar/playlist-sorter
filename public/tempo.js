const headerSize = 12;
const recordSize = 10;
export const maxTempoBytes = 128 * 1024 * 1024;

// PSBPM001: a little-endian count followed by sorted (ISRC key, BPM × 100) records.
export function readTempoIndex(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < headerSize || view.byteLength > maxTempoBytes
    || new TextDecoder().decode(buffer.slice(0, 8)) !== 'PSBPM001') {
    throw new Error('Choose a Playlist Sorter .tempo index.');
  }
  const count = view.getUint32(8, true);
  if (!count || headerSize + count * recordSize !== view.byteLength) {
    throw new Error('The tempo index is incomplete.');
  }
  return {
    count,
    bpm(isrc) {
      if (!/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(isrc)) return null;
      const key = BigInt(parseInt(isrc.slice(0, 5), 36) * 10_000_000 + Number(isrc.slice(5)));
      let first = 0;
      let last = count - 1;
      while (first <= last) {
        const middle = Math.floor((first + last) / 2);
        const offset = headerSize + middle * recordSize;
        const entry = view.getBigUint64(offset, true);
        if (entry < key) first = middle + 1;
        else if (entry > key) last = middle - 1;
        else {
          const bpm = view.getUint16(offset + 8, true) / 100;
          return bpm >= 1 && bpm <= 400 ? bpm : null;
        }
      }
      return null;
    },
  };
}
