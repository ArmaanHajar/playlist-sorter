"""Build a local tempo index from Foldlight's CC0 AcousticBrainz snapshot."""

import argparse
import json
import re
import struct
import tarfile
from pathlib import Path
from tempfile import TemporaryDirectory


def build(snapshot, output):
    entries = {}
    with tarfile.open(snapshot, "r|gz") as archive:
        for member in archive:
            if not member.isfile() or not re.fullmatch(r"[^/]+/v1/[a-f0-9]{3}\.json", member.name):
                continue
            with archive.extractfile(member) as file:
                shard = json.load(file)
            for isrc, (tempo, _, _) in shard.items():
                if not re.fullmatch(r"[A-Z]{2}[A-Z0-9]{3}[0-9]{7}", isrc) or not 10 <= tempo <= 4000:
                    continue
                key = int(isrc[:5], 36) * 10_000_000 + int(isrc[5:])
                if key in entries:
                    raise ValueError(f"Duplicate recording ISRC: {isrc}")
                entries[key] = tempo * 10
    if not entries:
        raise ValueError("No tempos found. Use the Foldlight v1 archive.")
    with TemporaryDirectory(prefix="tempo-index-", dir=output.parent) as temporary:
        staged = Path(temporary) / "acousticbrainz.tempo"
        with staged.open("wb") as file:
            file.write(struct.pack("<8sI", b"PSBPM001", len(entries)))
            for key in sorted(entries):
                file.write(struct.pack("<QH", key, entries[key]))
        staged.replace(output)
    return len(entries)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path, help="Foldlight tempo data source archive (.tar.gz)")
    parser.add_argument("output", type=Path, help="Destination .tempo file")
    args = parser.parse_args()
    count = build(args.snapshot, args.output)
    print(f"Wrote {count:,} ISRC-level BPM estimates.")
