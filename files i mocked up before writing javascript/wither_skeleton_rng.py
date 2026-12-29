import argparse, hashlib, math, struct

M = (1 << 64) - 1
GOLDEN = 0x9E3779B97F4A7C15
SILVER = 0x6A09E667F3BCC909
SEQ_ID = "minecraft:entities/wither_skeleton"
ITEMS = ("coal", "bone", "skull")
VERSIONS = ("1.20-pre1", "1.20-pre3", "1.20", "1.21+")  # pre1-2, pre3-4, pre5-1.20.6, newer


def f32(x):
    return struct.unpack("f", struct.pack("f", x))[0]


def mix13(z):
    z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & M
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & M
    return z ^ (z >> 31)


def rotl(x, k):
    return ((x << k) | (x >> (64 - k))) & M


class Xoroshiro:
    def __init__(self, world_seed, seq_id=SEQ_ID, version="1.21+"):
        lo = (world_seed & M) ^ SILVER
        hi = (lo + GOLDEN) & M
        d = hashlib.md5(seq_id.encode("utf-8")).digest()
        md_lo, md_hi = int.from_bytes(d[:8], "big"), int.from_bytes(d[8:], "big")
        if version in ("1.20-pre1", "1.20-pre3"):   # mix, then XOR
            self.s0, self.s1 = mix13(lo) ^ md_lo, mix13(hi) ^ md_hi
        else:                                       # XOR, then mix
            self.s0, self.s1 = mix13(lo ^ md_lo), mix13(hi ^ md_hi)
        if not (self.s0 | self.s1):
            self.s0, self.s1 = GOLDEN, SILVER
        if version == "1.20-pre3":
            self.next_long()

    def next_long(self):
        a, b = self.s0, self.s1
        out = (rotl((a + b) & M, 17) + a) & M
        b ^= a
        self.s0 = rotl(a, 49) ^ b ^ ((b << 21) & M)
        self.s1 = rotl(b, 28)
        return out

    def next_int(self, bound):
        m = (self.next_long() & 0xFFFFFFFF) * bound
        if (m & 0xFFFFFFFF) < bound:
            threshold = ((1 << 32) - bound) % bound
            while (m & 0xFFFFFFFF) < threshold:
                m = (self.next_long() & 0xFFFFFFFF) * bound
        return m >> 32

    def next_float(self):
        return (self.next_long() >> 40) * 2.0 ** -24


def skull_chance(looting, version):
    if looting == 0:
        return f32(0.025)
    if version == "1.21+":   # base + per_level_above_first * (L - 1)
        return f32(f32(0.035) + f32(f32(0.01) * (looting - 1)))
    return f32(f32(0.025) + f32(looting * f32(0.01)))


def kills(rng, looting=0, version="1.21+"):
    """Yield (coal, bone, skull) for kill 1, 2, 3, ..."""
    chance = skull_chance(looting, version)

    def bonus(count):
        count = max(count, 0)          # a -1 stack counts as 0 before Looting adds
        if looting:                    # Looting 0 makes NO RNG call
            count += math.floor(f32(looting * rng.next_float()) + 0.5)
        return count

    while True:
        coal = bonus(rng.next_int(3) - 1)   # pool 1: uniform -1..1
        bone = bonus(rng.next_int(3))       # pool 2: uniform 0..2
        skull = int(rng.next_float() < chance)  # pool 3
        yield coal, bone, skull


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("seed", type=int, help="numeric world seed (from /seed)")
    p.add_argument("--looting", type=int, default=0)
    p.add_argument("--version", choices=VERSIONS, default="1.21+")
    p.add_argument("--item", choices=ITEMS, default="skull")
    p.add_argument("--count", type=int, default=1, help="target running total")
    p.add_argument("--streak", type=int, help="find N skulls in a row instead")
    p.add_argument("--max-kills", type=int, default=10_000_000)
    p.add_argument("--show", type=int, default=0, help="print the first N kills")
    p.add_argument("--check", action="store_true", help="values to compare in game")
    a = p.parse_args()

    if a.check:
        r = Xoroshiro(a.seed, version=a.version)
        print("/random reset", SEQ_ID)
        print(f"then run 5x: /random value 0..99 {SEQ_ID}")
        print("expected:", [r.next_int(100) for _ in range(5)])
        return

    if a.show:
        gen = kills(Xoroshiro(a.seed, version=a.version), a.looting, a.version)
        for k in range(1, a.show + 1):
            print(k, dict(zip(ITEMS, next(gen))))

    gen = kills(Xoroshiro(a.seed, version=a.version), a.looting, a.version)
    idx, total, run = ITEMS.index(a.item), 0, 0
    for k in range(1, a.max_kills + 1):
        drop = next(gen)
        if a.streak:
            run = run + 1 if drop[2] else 0
            if run == a.streak:
                print(f"{a.streak} skulls in a row: kills {k - run + 1} to {k}")
                return
        else:
            total += drop[idx]
            if total >= a.count:
                print(f"{a.count} {a.item} reached on kill {k} (total {total})")
                return
    print(f"not found within {a.max_kills} kills")


if __name__ == "__main__":
    main()
