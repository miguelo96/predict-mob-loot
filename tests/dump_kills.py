#!/usr/bin/env python3
"""Print a compact string of per-kill pearl drops from enderman_rng.py for Node tests.

Usage: python tests/dump_kills.py SEED LOOTING COUNT [SEQUENCE_ID]
Each character is one kill's pearl count (0-4).
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import enderman_rng as reference  # noqa: E402


def main():
    seed, looting, count = int(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3])
    seq_id = sys.argv[4] if len(sys.argv) > 4 else reference.SEQ_ID
    gen = reference.kills(reference.Xoroshiro(seed, seq_id), looting)
    sys.stdout.write("".join(str(next(gen)) for _ in range(count)))


if __name__ == "__main__":
    main()
