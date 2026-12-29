#!/usr/bin/env python3
"""Print per-kill wither skeleton drops from wither_skeleton_rng.py for Node tests.

Usage: python tests/dump_wither.py SEED LOOTING VERSION COUNT
Each kill is three digits: coal, bone, skull.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import wither_skeleton_rng as reference  # noqa: E402


def main():
    seed, looting, version, count = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3], int(sys.argv[4])
    gen = reference.kills(reference.Xoroshiro(seed, version=version), looting, version)
    sys.stdout.write("".join("%d%d%d" % next(gen) for _ in range(count)))


if __name__ == "__main__":
    main()
