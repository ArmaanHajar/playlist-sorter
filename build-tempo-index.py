"""Build a local recording tempo index from CC0 AcousticBrainz and MusicBrainz data."""

import argparse
import csv
import math
import re
import sqlite3
import struct
import tarfile
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID


def identifiers(path):
    with path.open(encoding="utf-8", newline="") as file:
        reader = csv.DictReader(file)
        if not {"isrc", "mbid"} <= set(reader.fieldnames or []):
            raise ValueError("The MusicBrainz CSV needs isrc and mbid columns.")
        for row in reader:
            isrc = row["isrc"].replace("-", "").upper()
            if re.fullmatch(r"[A-Z]{2}[A-Z0-9]{3}[0-9]{7}", isrc):
                yield isrc, UUID(row["mbid"]).bytes


def tempos(path):
    with tarfile.open(path, "r|zst") as archive:
        for member in archive:
            if not member.isfile() or not member.name.endswith("-rhythm.csv"):
                continue
            with archive.extractfile(member) as file:
                reader = csv.reader(line.decode("utf-8") for line in file)
                header = next(reader, [])
                if not {"mbid", "submission_offset", "bpm"} <= set(header):
                    raise ValueError("Use the AcousticBrainz rhythm archive.")
                mbid_col, offset_col, bpm_col = (header.index(name) for name in ("mbid", "submission_offset", "bpm"))
                for row in reader:
                    if row[offset_col] != "0":
                        continue
                    try:
                        bpm = float(row[bpm_col])
                    except ValueError:
                        continue
                    if math.isfinite(bpm) and 1 <= bpm <= 400:
                        yield UUID(row[mbid_col]).bytes, round(bpm * 100)
            return
    raise ValueError("The AcousticBrainz archive did not contain a rhythm CSV.")


def build(mapping, rhythm, output):
    with TemporaryDirectory(prefix="tempo-index-", dir=output.parent) as temporary:
        temporary = Path(temporary)
        with closing(sqlite3.connect(temporary / "build.sqlite3")) as db:
            db.execute("CREATE TABLE identifiers (isrc TEXT, mbid BLOB)")
            db.executemany("INSERT INTO identifiers VALUES (?, ?)", identifiers(mapping))
            db.execute("""
                CREATE TABLE unique_identifiers AS
                SELECT isrc, MIN(mbid) AS mbid
                FROM identifiers GROUP BY isrc HAVING COUNT(DISTINCT mbid) = 1
            """)
            db.execute("DROP TABLE identifiers")
            db.execute("CREATE TABLE tempos (mbid BLOB PRIMARY KEY, bpm INTEGER) WITHOUT ROWID")
            db.executemany("INSERT INTO tempos VALUES (?, ?)", tempos(rhythm))
            staged = temporary / "acousticbrainz.tempo"
            count = 0
            with staged.open("wb") as file:
                file.write(struct.pack("<8sI", b"PSBPM001", 0))
                for isrc, bpm in db.execute("""
                    SELECT isrc, bpm FROM unique_identifiers JOIN tempos USING (mbid) ORDER BY isrc
                """):
                    key = int(isrc[:5], 36) * 10_000_000 + int(isrc[5:])
                    file.write(struct.pack("<QH", key, bpm))
                    count += 1
                file.seek(8)
                file.write(struct.pack("<I", count))
            if not count:
                raise ValueError("No recordings matched between the two archives.")
            staged.replace(output)
    return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("musicbrainz_csv", type=Path, help="CSV with isrc and mbid headers")
    parser.add_argument("rhythm_archive", type=Path, help="AcousticBrainz rhythm.tar.zst")
    parser.add_argument("output", type=Path, help="Destination .tempo file")
    args = parser.parse_args()
    count = build(args.musicbrainz_csv, args.rhythm_archive, args.output)
    print(f"Wrote {count:,} recording-level BPM estimates.")
