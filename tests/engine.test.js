'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const EndermanEngine = require('../engine.js');
const engine = EndermanEngine();

const SEED_GAME_CHECKED = '-3330882304254873231';
const SEED_12345 = '12345';
const PYTHON_HELPER = path.join(__dirname, 'dump_kills.py');

function pearlsFor(seed, looting, count) {
  const rng = engine.createRng(seed);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(engine.nextKill(rng, looting));
  }
  return out;
}

function nextIntsFor(seed, bound, count) {
  const rng = engine.createRng(seed);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(rng.nextInt(bound));
  }
  return out;
}

function past(withoutLooting, withLooting) {
  return { pastWithoutLooting: withoutLooting, pastWithLooting: withLooting };
}

function witherDropsFor(seed, looting, count, version) {
  const rng = engine.createWitherRng(seed, version);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(engine.nextWitherKill(rng, looting));
  }
  return out;
}

function firstSkullKills(drops) {
  const kills = [];
  for (let i = 0; i < drops.length; i++) {
    if (drops[i].skull) {
      kills.push(i + 1);
    }
  }
  return kills;
}

function planSkulls(options) {
  return engine.planRoute({ mob: 'wither', ...options });
}

function modesOf(result) {
  return result.plan.map((step) => (step.mode === 'hand' ? 'H' : 'L')).join('');
}

test('parseSeed parses decimal strings straight into signed 64-bit BigInt', () => {
  assert.equal(engine.parseSeed('0'), 0n);
  assert.equal(engine.parseSeed('-1'), -1n);
  assert.equal(engine.parseSeed('  +000123  '), 123n);
  assert.equal(engine.parseSeed('9007199254740993'), 9007199254740993n);
  assert.equal(engine.parseSeed('9223372036854775807'), (1n << 63n) - 1n);
  assert.equal(engine.parseSeed('-9223372036854775808'), -(1n << 63n));
});

test('parseSeed rejects non-integers, unsafe input types and out-of-range seeds', () => {
  const badStrings = [
    '',
    '   ',
    'abc',
    '1.5',
    '1e3',
    '0x10',
    '1_000',
    '12 34',
    '--1',
    '+-1',
    '12abc',
    '9223372036854775808',
    '-9223372036854775809',
    '99999999999999999999999999'
  ];
  for (const bad of badStrings) {
    assert.throws(() => engine.parseSeed(bad), RangeError, 'expected rejection of ' + JSON.stringify(bad));
  }
  for (const bad of [12345, 12345n, null, undefined, {}, []]) {
    assert.throws(() => engine.parseSeed(bad), RangeError);
  }
});

test('prompt vectors: seed -3330882304254873231', () => {
  assert.deepEqual(nextIntsFor(SEED_GAME_CHECKED, 100, 5), [8, 98, 85, 61, 91]);
  assert.deepEqual(
    pearlsFor(SEED_GAME_CHECKED, 0, 20),
    [0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 0, 1, 0]
  );
  assert.deepEqual(
    pearlsFor(SEED_GAME_CHECKED, 3, 20),
    [1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 1, 3, 1, 3, 2, 2, 3, 3, 3, 2]
  );
});

test('Looting 3 uses float32 rounding (Math.fround) like Java and the Python reference', () => {
  // Seed 210, Looting 3, kill 29704: 3 * f = 2.4999999403953552 in double,
  // but rounds to 2.5 as a float32, so floor(2.5 + 0.5) = 3 bonus pearls
  // (1 base + 3 = 4). Without Math.fround this kill would drop 3.
  const rng = engine.createRng('210');
  let pearls = 0;
  for (let k = 1; k <= 29704; k++) {
    pearls = engine.nextKill(rng, 3);
  }
  assert.equal(pearls, 4);
});

test('prompt vectors: seed 12345', () => {
  assert.deepEqual(nextIntsFor(SEED_12345, 100, 5), [81, 70, 91, 97, 43]);

  const pearls = engine.searchPearls({
    seed: SEED_12345,
    looting: 3,
    ...past(0, 0),
    target: 16,
    maxKills: 1000000
  });
  assert.equal(pearls.found, true);
  assert.equal(pearls.kill, 9);
  assert.equal(pearls.total, 17);
  assert.equal(pearls.pearls, 3);
  assert.equal(pearls.searched, 9);

  const dry = engine.searchDryRun({
    seed: SEED_12345,
    looting: 0,
    ...past(0, 0),
    target: 10,
    maxKills: 1000000
  });
  assert.equal(dry.found, true);
  assert.equal(dry.startKill, 1833);
  assert.equal(dry.endKill, 1842);
  assert.equal(dry.searched, 1842);
});

test('table shows absolute kill numbers and a running total from the first kill shown', () => {
  const full = pearlsFor(SEED_GAME_CHECKED, 0, 10);
  const table = engine.buildTable({
    seed: SEED_GAME_CHECKED,
    looting: 0,
    ...past(5, 0),
    count: 3
  });
  assert.equal(table.rows.length, 3);
  assert.equal(table.pastKills, 5);
  assert.equal(table.advanceCalls, 5);
  assert.deepEqual(
    table.rows.map((row) => row.kill),
    [6, 7, 8]
  );
  assert.deepEqual(
    table.rows.map((row) => row.pearls),
    [full[5], full[6], full[7]]
  );
  assert.deepEqual(
    table.rows.map((row) => row.total),
    [full[5], full[5] + full[6], full[5] + full[6] + full[7]]
  );
  assert.equal(table.rows[0].total, 0);
  assert.equal(table.rows[1].total, 1);
  assert.equal(table.rows[2].total, 2);
  assert.equal(table.total, 2);
});

test('table advances by without + 2 * with nextLong calls (Python-checked mix)', () => {
  const table = engine.buildTable({
    seed: SEED_12345,
    looting: 3,
    ...past(3, 2),
    count: 12
  });
  assert.equal(table.pastKills, 5);
  assert.equal(table.advanceCalls, 7);
  assert.deepEqual(
    table.rows.map((row) => row.kill),
    [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]
  );
  assert.deepEqual(
    table.rows.map((row) => row.pearls),
    [2, 0, 3, 4, 2, 4, 3, 4, 4, 2, 2, 4]
  );
  assert.deepEqual(
    table.rows.map((row) => row.total),
    [2, 2, 5, 9, 11, 15, 18, 22, 26, 28, 30, 34]
  );
});

test('(10 without Looting, 0 with) and (0 without, 5 with) give identical predictions', () => {
  // Both advance the RNG by 10 nextLong() calls, so the next drops and
  // running totals are identical. Their kill numbers differ by 5 because
  // (10, 0) has 10 past kills while (0, 5) has 5.
  for (const seed of [SEED_12345, SEED_GAME_CHECKED]) {
    for (const looting of [0, 1, 2, 3]) {
      const tableA = engine.buildTable({ seed, looting, ...past(10, 0), count: 25 });
      const tableB = engine.buildTable({ seed, looting, ...past(0, 5), count: 25 });
      assert.equal(tableA.pastKills, 10);
      assert.equal(tableB.pastKills, 5);
      assert.equal(tableA.advanceCalls, 10);
      assert.equal(tableB.advanceCalls, 10);
      assert.deepEqual(
        tableA.rows.map((row) => row.kill),
        Array.from({ length: 25 }, (_, i) => 11 + i)
      );
      assert.deepEqual(
        tableB.rows.map((row) => row.kill),
        Array.from({ length: 25 }, (_, i) => 6 + i)
      );
      assert.deepEqual(
        tableA.rows.map((row) => row.pearls),
        tableB.rows.map((row) => row.pearls)
      );
      assert.deepEqual(
        tableA.rows.map((row) => row.total),
        tableB.rows.map((row) => row.total)
      );

      // Those drops are exactly what 10 raw nextLong() calls give.
      const rng = engine.createRng(seed);
      for (let i = 0; i < 10; i++) {
        rng.nextLong();
      }
      const raw = [];
      for (let i = 0; i < 25; i++) {
        raw.push(engine.nextKill(rng, looting));
      }
      assert.deepEqual(tableA.rows.map((row) => row.pearls), raw);
      assert.deepEqual(tableB.rows.map((row) => row.pearls), raw);

      const pearlsA = engine.searchPearls({ seed, looting, ...past(10, 0), target: 30, maxKills: 5000 });
      const pearlsB = engine.searchPearls({ seed, looting, ...past(0, 5), target: 30, maxKills: 5000 });
      for (const field of ['found', 'target', 'pearls', 'total', 'searched', 'maxKills', 'looting', 'advanceCalls']) {
        assert.equal(pearlsA[field], pearlsB[field], 'pearls.' + field);
      }
      assert.equal(
        pearlsA.kill === null ? null : pearlsA.kill - 5,
        pearlsB.kill,
        'pearls.kill is shifted by the 5 extra past kills'
      );

      const dryA = engine.searchDryRun({ seed, looting, ...past(10, 0), target: 5, maxKills: 20000 });
      const dryB = engine.searchDryRun({ seed, looting, ...past(0, 5), target: 5, maxKills: 20000 });
      for (const field of ['found', 'target', 'longestRun', 'searched', 'maxKills', 'looting', 'advanceCalls']) {
        assert.equal(dryA[field], dryB[field], 'dry.' + field);
      }
      assert.equal(
        dryA.startKill === null ? null : dryA.startKill - 5,
        dryB.startKill,
        'dry.startKill is shifted by the 5 extra past kills'
      );
      assert.equal(
        dryA.endKill === null ? null : dryA.endKill - 5,
        dryB.endKill,
        'dry.endKill is shifted by the 5 extra past kills'
      );
    }
  }

  // Python reference: seed 12345 after 10 nextLong() calls, Looting 3.
  const checked = engine.buildTable({ seed: SEED_12345, looting: 3, ...past(0, 5), count: 20 });
  assert.deepEqual(
    checked.rows.map((row) => row.kill),
    Array.from({ length: 20 }, (_, i) => 6 + i)
  );
  assert.deepEqual(
    checked.rows.map((row) => row.pearls),
    [1, 3, 1, 3, 1, 4, 3, 1, 2, 2, 4, 1, 2, 1, 1, 0, 0, 3, 3, 2]
  );
});

test('search continues after past kills (Python-checked values)', () => {
  const pearls = engine.searchPearls({
    seed: SEED_12345,
    looting: 3,
    ...past(0, 9),
    target: 16,
    maxKills: 1000000
  });
  assert.equal(pearls.found, true);
  assert.equal(pearls.kill, 16);
  assert.equal(pearls.pearls, 4);
  assert.equal(pearls.total, 17);
  assert.equal(pearls.searched, 7);
  assert.equal(pearls.pastKills, 9);
  assert.equal(pearls.advanceCalls, 18);

  const pearlsL0 = engine.searchPearls({
    seed: SEED_12345,
    looting: 0,
    ...past(5, 0),
    target: 10,
    maxKills: 1000000
  });
  assert.equal(pearlsL0.found, true);
  assert.equal(pearlsL0.kill, 22);
  assert.equal(pearlsL0.total, 10);
  assert.equal(pearlsL0.searched, 17);
  assert.equal(pearlsL0.pastKills, 5);
  assert.equal(pearlsL0.advanceCalls, 5);

  const dryL0 = engine.searchDryRun({
    seed: SEED_12345,
    looting: 0,
    ...past(5, 0),
    target: 10,
    maxKills: 1000000
  });
  assert.equal(dryL0.found, true);
  assert.equal(dryL0.startKill, 1833);
  assert.equal(dryL0.endKill, 1842);
  assert.equal(dryL0.searched, 1837);

  const dryL3 = engine.searchDryRun({
    seed: SEED_12345,
    looting: 3,
    ...past(0, 100),
    target: 5,
    maxKills: 1000000
  });
  assert.equal(dryL3.found, true);
  assert.equal(dryL3.startKill, 122314);
  assert.equal(dryL3.endKill, 122318);
  assert.equal(dryL3.searched, 122218);
  assert.equal(dryL3.pastKills, 100);
  assert.equal(dryL3.advanceCalls, 200);
});

test('searches report not found within the kill limit', () => {
  const pearls = engine.searchPearls({
    seed: SEED_12345,
    looting: 0,
    ...past(0, 0),
    target: 1000000000,
    maxKills: 1000
  });
  assert.equal(pearls.found, false);
  assert.equal(pearls.kill, null);
  assert.equal(pearls.searched, 1000);
  assert.equal(pearls.total, pearlsFor(SEED_12345, 0, 1000).reduce((a, b) => a + b, 0));

  const dry = engine.searchDryRun({
    seed: SEED_12345,
    looting: 0,
    ...past(0, 0),
    target: 50,
    maxKills: 1000
  });
  assert.equal(dry.found, false);
  assert.equal(dry.startKill, null);
  assert.equal(dry.endKill, null);
  assert.equal(dry.searched, 1000);
  assert.ok(dry.longestRun > 0 && dry.longestRun < 50);
});

test('progress callbacks cover advance and search phases', () => {
  const events = [];
  engine.searchPearls({
    seed: SEED_12345,
    looting: 0,
    ...past(40, 30),
    target: 1000000000,
    maxKills: 1000,
    onProgress: (info) => events.push(info)
  });
  const advance = events.filter((e) => e.phase === 'advance');
  const search = events.filter((e) => e.phase === 'search');
  assert.equal(advance.length, 100);
  assert.deepEqual(advance[advance.length - 1], { phase: 'advance', done: 100, total: 100 });
  assert.deepEqual(search[0], { phase: 'search', done: 0, total: 1000 });
  assert.ok(search.length > 2);
  for (let i = 1; i < search.length; i++) {
    assert.ok(search[i].done > search[i - 1].done);
    assert.equal(search[i].total, 1000);
  }
});

test('input validation rejects bad looting, counts and past kills', () => {
  const base = { seed: SEED_12345, looting: 0, ...past(0, 0) };
  assert.throws(() => engine.buildTable({ ...base, looting: -1, count: 5 }), RangeError);
  assert.throws(() => engine.buildTable({ ...base, looting: 4, count: 5 }), RangeError);
  assert.throws(() => engine.buildTable({ ...base, looting: 1.5, count: 5 }), RangeError);
  assert.throws(() => engine.buildTable({ ...base, pastWithoutLooting: -1, count: 5 }), RangeError);
  assert.throws(() => engine.buildTable({ ...base, pastWithLooting: -1, count: 5 }), RangeError);
  assert.throws(() => engine.buildTable({ ...base, pastWithoutLooting: '1.5', count: 5 }), RangeError);
  assert.throws(() => engine.buildTable({ ...base, pastWithLooting: 1.5, count: 5 }), RangeError);
  assert.throws(() => engine.buildTable({ seed: SEED_12345, looting: 0, count: 5 }), RangeError);
  assert.throws(() => engine.buildTable({ ...base, count: 0 }), RangeError);
  assert.throws(
    () => engine.buildTable({ ...base, count: engine.MAX_TABLE_ROWS + 1 }),
    RangeError
  );
  // Past kills total or advance count beyond the exactly representable range.
  assert.throws(
    () => engine.buildTable({ ...base, pastWithoutLooting: 9007199254740991, pastWithLooting: 1, count: 2 }),
    RangeError
  );
  assert.throws(
    () => engine.buildTable({ ...base, pastWithoutLooting: 4503599627370496, pastWithLooting: 4503599627370495, count: 2 }),
    RangeError
  );
  // Kill numbers (past kills + rows) would lose precision.
  assert.throws(
    () => engine.buildTable({ ...base, pastWithoutLooting: 9007199254740990, count: 2 }),
    RangeError
  );
  assert.throws(() => engine.searchPearls({ ...base, target: 0, maxKills: 10 }), RangeError);
  assert.throws(() => engine.searchPearls({ ...base, target: 1, maxKills: 0 }), RangeError);
  assert.throws(
    () => engine.searchPearls({ seed: SEED_12345, looting: 0, target: 1, maxKills: 10 }),
    RangeError
  );
  assert.throws(() => engine.searchDryRun({ ...base, target: 0, maxKills: 10 }), RangeError);
  assert.throws(
    () => engine.searchDryRun({ seed: SEED_12345, looting: 0, target: 1, maxKills: 10 }),
    RangeError
  );
  assert.throws(
    () => engine.searchDryRun({ ...base, pastWithoutLooting: 9007199254740990, target: 1, maxKills: 2 }),
    RangeError
  );
  assert.throws(() => engine.createRng(12345), RangeError);
});

test('seed fields start empty and do not ask phones for a digits-only keypad', () => {
  // The iPhone numeric keypad has no minus key, so negative seeds need text.
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  for (const id of ['seed', 'blaze-seed', 'wither-seed']) {
    const seedInput = html.match(new RegExp('<input id="' + id + '"[^>]*>'))[0];
    assert.match(seedInput, /inputmode="text"/);
    assert.match(seedInput, / value=""/);
  }
});

test('engine function is self-contained when evaluated in a fresh context (Worker from Blob path)', () => {
  const isolated = vm.runInNewContext('(' + EndermanEngine.toString() + ')()', {});
  assert.equal(isolated.parseSeed(SEED_12345), 12345n);
  assert.deepEqual(
    Array.from({ length: 5 }, (() => {
      const rng = isolated.createRng(SEED_12345);
      return () => rng.nextInt(100);
    })()),
    [81, 70, 91, 97, 43]
  );
  const table = isolated.buildTable({ seed: SEED_GAME_CHECKED, looting: 0, ...past(0, 0), count: 20 });
  assert.deepEqual(
    Array.from(table.rows, (row) => row.pearls),
    [0, 1, 1, 1, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 0, 1, 0]
  );
  const dry = isolated.searchDryRun({ seed: SEED_12345, looting: 0, ...past(0, 0), target: 10, maxKills: 1000000 });
  assert.equal(dry.startKill, 1833);
  assert.equal(dry.endKill, 1842);

  const wither = isolated.buildWitherTable({
    seed: SEED_GAME_CHECKED,
    looting: 0,
    ...past(0, 0),
    count: 3
  });
  assert.deepEqual(
    Array.from(wither.rows, (row) => [row.coal, row.bone, row.skull]),
    [
      [0, 1, 0],
      [1, 2, 1],
      [0, 2, 0]
    ]
  );
  const plan = isolated.planRoute({
    mob: 'wither',
    seed: SEED_GAME_CHECKED,
    ...past(0, 0),
    target: 3,
    maxKills: 1000
  });
  assert.equal(plan.kills, 17);
  assert.equal(plan.switches, 1);
  assert.deepEqual(Array.from(plan.hitKills), [2, 7, 17]);
  assert.equal(plan.handOnlyKills, 74);
  assert.equal(plan.lootingOnlyKills, 68);
});

function findPython() {
  const candidates = [process.env.PYTHON, 'python', 'python3'].filter(Boolean);
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) {
      return candidate;
    }
  }
  throw new Error('Python 3 was not found (tried: ' + candidates.join(', ') + ')');
}

function pythonKills(python, seed, looting, count, seqId) {
  const stdout = execFileSync(
    python,
    [PYTHON_HELPER, seed, String(looting), String(count)].concat(seqId || []),
    {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      env: Object.assign({}, process.env, { PYTHONDONTWRITEBYTECODE: '1' })
    }
  );
  assert.equal(stdout.length, count, 'Python printed ' + stdout.length + ' kills, expected ' + count);
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = stdout.charCodeAt(i) - 48;
    assert.ok(out[i] >= 0 && out[i] <= 4, 'unexpected Python drop value at kill ' + (i + 1));
  }
  return out;
}

test('JavaScript matches enderman_rng.py over 100,000 kills per seed and Looting level', () => {
  const python = findPython();
  const count = 100000;
  const seeds = [
    '0',
    '-1',
    '9223372036854775807',
    '-9223372036854775808',
    '210',
    SEED_12345,
    SEED_GAME_CHECKED
  ];
  const cases = [];
  for (const seed of seeds) {
    for (const looting of [0, 3]) {
      cases.push({ seed, looting });
    }
  }
  // Extra Looting levels on one seed to cover every rounding branch.
  cases.push({ seed: SEED_12345, looting: 1 });
  cases.push({ seed: SEED_12345, looting: 2 });

  for (const item of cases) {
    const expected = pythonKills(python, item.seed, item.looting, count);
    const actual = pearlsFor(item.seed, item.looting, count);
    for (let i = 0; i < count; i++) {
      if (actual[i] !== expected[i]) {
        assert.fail(
          'Mismatch at seed ' + item.seed + ', Looting ' + item.looting + ', kill ' + (i + 1) +
            ': JavaScript=' + actual[i] + ', Python=' + expected[i]
        );
      }
    }
  }
  assert.equal(cases.length, 16);
});

test('wither skeleton pools: coal, bones and skull for the fresh sequence', () => {
  // Expected values from an independent Python implementation of the three
  // vanilla wither skeleton loot pools and the wither_skeleton sequence.
  const hand = witherDropsFor(SEED_GAME_CHECKED, 0, 20);
  assert.deepEqual(
    hand.map((d) => d.coal),
    [0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1, 1, 1]
  );
  assert.deepEqual(
    hand.map((d) => d.bone),
    [1, 2, 2, 0, 0, 0, 2, 0, 0, 0, 1, 2, 2, 1, 1, 0, 0, 0, 2, 0]
  );
  assert.deepEqual(
    hand.map((d) => d.skull),
    [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  );

  const looting = witherDropsFor(SEED_GAME_CHECKED, 3, 20);
  assert.deepEqual(
    looting.map((d) => d.coal),
    [2, 2, 3, 3, 1, 1, 3, 2, 1, 1, 1, 2, 2, 3, 3, 2, 1, 1, 2, 1]
  );
  assert.deepEqual(
    looting.map((d) => d.bone),
    [1, 4, 2, 2, 2, 2, 2, 3, 3, 1, 2, 4, 3, 2, 2, 2, 0, 4, 4, 4]
  );
  assert.deepEqual(
    looting.map((d) => d.skull),
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  );

  assert.equal(engine.witherKillCalls(0), 3);
  for (const level of [1, 2, 3]) {
    assert.equal(engine.witherKillCalls(level), 5);
  }
  assert.equal(engine.witherSkullChance(0), Math.fround(0.025));
  assert.equal(engine.witherSkullChance(3), Math.fround(0.055));
  assert.equal(
    engine.witherSkullChance(3),
    Math.fround(Math.fround(0.025) + Math.fround(3 * Math.fround(0.01)))
  );
});

test('wither skeleton third skull: 74 kills bare hand, 68 with Looting III', () => {
  const bare = firstSkullKills(witherDropsFor(SEED_GAME_CHECKED, 0, 100));
  assert.deepEqual(bare.slice(0, 3), [2, 69, 74]);
  const looting = firstSkullKills(witherDropsFor(SEED_GAME_CHECKED, 3, 100));
  assert.deepEqual(looting.slice(0, 3), [41, 59, 68]);
});

test('wither table advances by 3 calls per hand kill and 5 per Looting kill', () => {
  // 10 hand kills = 30 RNG calls; 6 Looting kills = 30 RNG calls.
  const tableA = engine.buildWitherTable({
    seed: SEED_12345,
    looting: 3,
    ...past(10, 0),
    count: 25
  });
  const tableB = engine.buildWitherTable({
    seed: SEED_12345,
    looting: 3,
    ...past(0, 6),
    count: 25
  });
  assert.equal(tableA.pastKills, 10);
  assert.equal(tableB.pastKills, 6);
  assert.equal(tableA.advanceCalls, 30);
  assert.equal(tableB.advanceCalls, 30);
  assert.deepEqual(
    tableA.rows.map((row) => row.kill),
    Array.from({ length: 25 }, (_, i) => 11 + i)
  );
  assert.deepEqual(
    tableB.rows.map((row) => row.kill),
    Array.from({ length: 25 }, (_, i) => 7 + i)
  );
  for (const field of ['coal', 'bone', 'skull', 'coalTotal', 'boneTotal', 'skullTotal']) {
    assert.deepEqual(
      tableA.rows.map((row) => row[field]),
      tableB.rows.map((row) => row[field]),
      field
    );
  }

  const rng = engine.createWitherRng(SEED_12345);
  for (let i = 0; i < 30; i++) {
    rng.nextLong();
  }
  for (let i = 0; i < 25; i++) {
    const expected = engine.nextWitherKill(rng, 3);
    assert.equal(tableA.rows[i].coal, expected.coal);
    assert.equal(tableA.rows[i].bone, expected.bone);
    assert.equal(tableA.rows[i].skull, expected.skull);
  }

  const mixed = engine.buildWitherTable({
    seed: SEED_12345,
    looting: 0,
    ...past(3, 2),
    count: 4
  });
  assert.equal(mixed.pastKills, 5);
  assert.equal(mixed.advanceCalls, 19); // 3*3 + 5*2
  assert.deepEqual(
    mixed.rows.map((row) => row.kill),
    [6, 7, 8, 9]
  );
});

test('skull planner: fresh sequence, 3 skulls takes 17 kills with one switch', () => {
  const result = planSkulls({
    seed: SEED_GAME_CHECKED,
    ...past(0, 0),
    target: 3,
    maxKills: 1000
  });
  assert.equal(result.found, true);
  assert.equal(result.kills, 17);
  assert.equal(result.switches, 1);
  assert.equal(result.plan.length, 17);
  assert.equal(modesOf(result), 'HHHHHHLLLLLLLLLLL');
  assert.deepEqual(result.relativeHitKills, [2, 7, 17]);
  assert.deepEqual(result.hitKills, [2, 7, 17]);
  assert.equal(result.total, 3);
  assert.equal(result.callsUsed, 6 * 3 + 11 * 5);
  assert.equal(result.callsUsed, 73);
  assert.equal(result.advanceCalls, 0);
  assert.equal(result.endOffset, 73);
  assert.equal(result.handOnlyKills, 74);
  assert.equal(result.lootingOnlyKills, 68);

  // Every planned kill really drops what the plan says when replayed.
  const rng = engine.createWitherRng(SEED_GAME_CHECKED);
  let total = 0;
  for (let i = 0; i < result.plan.length; i++) {
    const step = result.plan[i];
    assert.equal(step.index, i + 1);
    assert.equal(step.kill, i + 1);
    assert.equal(step.calls, step.mode === 'hand' ? 3 : 5);
    assert.equal(step.looting, step.mode === 'hand' ? 0 : 3);
    assert.equal(step.startCall, step.index === 1 ? 0 : result.plan[i - 1].endCall);
    const drop = engine.nextWitherKill(rng, step.looting);
    assert.equal(drop.skull, step.skull);
    total += drop.skull;
    assert.equal(step.total, total);
  }
  assert.equal(total, 3);
  assert.equal(
    result.plan.filter((step) => step.mode === 'hand').length,
    6
  );
  assert.equal(
    result.plan.filter((step) => step.mode === 'looting').length,
    11
  );
});

test('skull planner: fewer targets, past kills and weapon-choice equivalence', () => {
  const one = planSkulls({
    seed: SEED_GAME_CHECKED,
    target: 1,
    maxKills: 100
  });
  assert.equal(one.found, true);
  assert.equal(one.kills, 2);
  assert.equal(one.switches, 0);
  assert.equal(modesOf(one), 'HH');
  assert.deepEqual(one.relativeHitKills, [2]);

  const two = planSkulls({
    seed: SEED_GAME_CHECKED,
    target: 2,
    maxKills: 100
  });
  assert.equal(two.kills, 7);
  assert.equal(two.switches, 1);
  assert.equal(modesOf(two), 'HHHHHHL');
  assert.deepEqual(two.relativeHitKills, [2, 7]);

  // One past hand kill advances 3 calls: this starts at fresh kill 2.
  const afterHand = planSkulls({
    seed: SEED_GAME_CHECKED,
    ...past(1, 0),
    target: 3,
    maxKills: 100
  });
  assert.equal(afterHand.found, true);
  assert.equal(afterHand.kills, 16);
  assert.equal(afterHand.switches, 1);
  assert.equal(modesOf(afterHand), 'HHHHHLLLLLLLLLLL');
  assert.deepEqual(afterHand.relativeHitKills, [1, 6, 16]);
  assert.deepEqual(afterHand.hitKills, [2, 7, 17]);
  assert.equal(afterHand.advanceCalls, 3);
  assert.equal(afterHand.callsUsed, 70);
  assert.equal(afterHand.endOffset, 73);

  // 10 past hand kills and 6 past Looting kills both advance 30 calls.
  for (const seed of [SEED_GAME_CHECKED, SEED_12345]) {
    const a = planSkulls({
      seed,
      ...past(10, 0),
      target: 3,
      maxKills: 1000
    });
    const b = planSkulls({
      seed,
      ...past(0, 6),
      target: 3,
      maxKills: 1000
    });
    assert.equal(a.found, true);
    assert.equal(b.found, true);
    assert.equal(a.advanceCalls, 30);
    assert.equal(b.advanceCalls, 30);
    assert.equal(a.pastKills, 10);
    assert.equal(b.pastKills, 6);
    assert.equal(a.kills, b.kills);
    assert.equal(a.switches, b.switches);
    assert.equal(a.handOnlyKills, b.handOnlyKills);
    assert.equal(a.lootingOnlyKills, b.lootingOnlyKills);
    assert.equal(a.callsUsed, b.callsUsed);
    assert.equal(modesOf(a), modesOf(b));
    assert.deepEqual(
      a.plan.map((step) => step.skull),
      b.plan.map((step) => step.skull)
    );
    assert.deepEqual(
      a.hitKills.map((kill) => kill - 4),
      b.hitKills
    );
    assert.deepEqual(
      a.plan.map((step) => step.kill - 4),
      b.plan.map((step) => step.kill)
    );
  }
});

test('skull planner: not found within the kill limit and comparison baselines', () => {
  const tooFew = planSkulls({
    seed: SEED_GAME_CHECKED,
    ...past(0, 0),
    target: 5,
    maxKills: 3
  });
  assert.equal(tooFew.found, false);
  assert.equal(tooFew.kills, null);
  assert.equal(tooFew.switches, null);
  assert.deepEqual(tooFew.plan, []);
  assert.deepEqual(tooFew.hitKills, []);
  assert.equal(tooFew.searchedKills, 0);
  assert.equal(tooFew.handOnlyKills, null);
  assert.equal(tooFew.lootingOnlyKills, null);

  const notYet = planSkulls({
    seed: SEED_GAME_CHECKED,
    ...past(0, 0),
    target: 3,
    maxKills: 15
  });
  assert.equal(notYet.found, false);
  assert.equal(notYet.kills, null);
  assert.equal(notYet.searchedKills, 15);
  assert.equal(notYet.handOnlyKills, null);
  assert.equal(notYet.lootingOnlyKills, null);

  const defaultLimit = planSkulls({
    seed: SEED_GAME_CHECKED,
    ...past(0, 0),
    target: 3
  });
  assert.equal(defaultLimit.found, true);
  assert.equal(defaultLimit.kills, 17);
  assert.equal(defaultLimit.maxKills, engine.DEFAULT_PLANNER_MAX_KILLS);
});

test('skull planner: progress callbacks and input validation', () => {
  const events = [];
  planSkulls({
    seed: SEED_GAME_CHECKED,
    ...past(2, 2),
    target: 3,
    maxKills: 100,
    onProgress: (info) => events.push(info)
  });
  const advance = events.filter((event) => event.phase === 'advance');
  const search = events.filter((event) => event.phase === 'search');
  assert.equal(advance.length, 16); // 3*2 + 5*2 calls, reported one by one
  assert.deepEqual(advance[advance.length - 1], { phase: 'advance', done: 16, total: 16 });
  assert.deepEqual(search[0], { phase: 'search', done: 0, total: 100 });
  assert.ok(search.length > 2);
  for (let i = 1; i < search.length; i++) {
    assert.ok(search[i].done > search[i - 1].done);
    assert.equal(search[i].total, 100);
  }

  const base = {
    seed: SEED_GAME_CHECKED,
    ...past(0, 0),
    target: 3,
    maxKills: 100
  };
  assert.throws(() => planSkulls({ ...base, seed: 'abc' }), RangeError);
  assert.throws(() => planSkulls({ ...base, target: 0 }), RangeError);
  assert.throws(() => planSkulls({ ...base, target: 1.5 }), RangeError);
  assert.throws(() => planSkulls({ ...base, maxKills: 0 }), RangeError);
  assert.throws(() => planSkulls({ ...base, pastWithoutLooting: -1 }), RangeError);
  assert.throws(() => planSkulls({ ...base, pastWithLooting: '1.5' }), RangeError);
  assert.throws(() => planSkulls({ ...base, version: '1.19' }), RangeError);
  assert.throws(
    () => planSkulls({ ...base, pastWithoutLooting: 9007199254740990, target: 1, maxKills: 2 }),
    RangeError
  );
  assert.throws(
    () => planSkulls({ ...base, pastWithLooting: 1801439850948199, target: 1, maxKills: 2 }),
    RangeError
  );

  assert.throws(() => engine.buildWitherTable({ seed: SEED_GAME_CHECKED, looting: 4, count: 5 }), RangeError);
  assert.throws(() => engine.buildWitherTable({ seed: SEED_GAME_CHECKED, looting: 0, count: 0 }), RangeError);
  assert.throws(
    () => engine.buildWitherTable({ seed: SEED_GAME_CHECKED, looting: 0, count: engine.MAX_TABLE_ROWS + 1 }),
    RangeError
  );
  assert.throws(
    () => engine.buildWitherTable({ seed: SEED_GAME_CHECKED, looting: 0, pastWithoutLooting: -1, count: 5 }),
    RangeError
  );
  assert.throws(
    () => engine.buildWitherTable({ seed: SEED_GAME_CHECKED, looting: 0, version: '1.19', count: 5 }),
    RangeError
  );
});

test('wither RNG version differences match the reference sequence rules', () => {
  // Python-checked nextInt(100) x5 for seed 12345 with the wither sequence.
  const expected = {
    '1.20-pre1': [22, 17, 3, 70, 1],
    '1.20-pre3': [17, 3, 70, 1, 64],
    '1.20': [74, 75, 12, 70, 64],
    '1.21+': [74, 75, 12, 70, 64]
  };
  for (const version of engine.VERSIONS) {
    const rng = engine.createWitherRng(SEED_12345, version);
    const actual = [];
    for (let i = 0; i < 5; i++) {
      actual.push(rng.nextInt(100));
    }
    assert.deepEqual(actual, expected[version], version);
  }
  assert.throws(() => engine.createWitherRng(SEED_12345, '1.19'), RangeError);

  // Same stable-1.20+ initialisation as createRng, but with the wither
  // sequence ID, so the drop sequence differs from the enderman sequence.
  assert.notDeepEqual(
    firstSkullKills(witherDropsFor(SEED_GAME_CHECKED, 0, 100)),
    firstSkullKills(pearlsFor(SEED_GAME_CHECKED, 0, 100).map((pearls) => ({ skull: pearls > 0 })))
  );
});

test('wither skeleton spec vectors: nextInt(100) and coal/bone/skull by hand', () => {
  const rng = engine.createWitherRng(SEED_GAME_CHECKED);
  assert.deepEqual([1, 2, 3, 4, 5].map(() => rng.nextInt(100)), [46, 42, 23, 76, 87]);
  assert.equal(
    witherDropsFor(SEED_GAME_CHECKED, 0, 20).map((d) => d.coal + '/' + d.bone + '/' + d.skull).join(' '),
    '0/1/0 1/2/1 0/2/0 0/0/0 0/0/0 1/0/0 0/2/0 1/0/0 0/0/0 0/0/0 1/1/0 1/2/0 0/2/0 0/1/0 0/1/0 0/0/0 0/0/0 1/0/0 1/2/0 1/0/0'
  );
});

test('past non-player wither deaths advance 2 calls each and count as deaths', () => {
  const base = { seed: SEED_12345, looting: 3, count: 25 };
  const drops = (t) => t.rows.map((r) => [r.coal, r.bone, r.skull]);
  // 15 * 2 = 10 * 3 = 6 * 5 = 30 calls.
  const nonPlayer = engine.buildWitherTable({ ...base, pastNonPlayer: 15 });
  assert.equal(nonPlayer.advanceCalls, 30);
  assert.equal(nonPlayer.rows[0].kill, 16);
  assert.deepEqual(drops(nonPlayer), drops(engine.buildWitherTable({ ...base, ...past(10, 0) })));
  assert.deepEqual(drops(nonPlayer), drops(engine.buildWitherTable({ ...base, ...past(0, 6) })));
  const mixed = engine.buildWitherTable({ ...base, ...past(3, 2), pastNonPlayer: 4 });
  assert.equal(mixed.advanceCalls, 3 * 3 + 5 * 2 + 2 * 4);
  assert.equal(mixed.pastKills, 9);
  assert.throws(() => engine.buildWitherTable({ ...base, pastNonPlayer: -1 }), RangeError);
  assert.throws(() => engine.buildWitherTable({ ...base, pastNonPlayer: 9007199254740991 }), RangeError);
});

test('JavaScript matches wither_skeleton_rng.py over 100,000 kills, every version', () => {
  const python = findPython();
  const count = 100000;
  const cases = [];
  for (const seed of ['0', '-1', '9223372036854775807', '-9223372036854775808', SEED_GAME_CHECKED]) {
    for (const looting of [0, 3]) {
      cases.push([seed, looting, '1.21+']);
    }
  }
  for (const version of engine.VERSIONS) {
    for (const looting of [0, 1, 2, 3]) {
      cases.push([SEED_12345, looting, version]);
    }
  }
  for (const [seed, looting, version] of cases) {
    const expected = execFileSync(
      python,
      [path.join(__dirname, 'dump_wither.py'), seed, String(looting), version, String(count)],
      {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        env: Object.assign({}, process.env, { PYTHONDONTWRITEBYTECODE: '1' })
      }
    );
    assert.equal(expected.length, count * 3);
    const rng = engine.createWitherRng(seed, version);
    for (let i = 0; i < count; i++) {
      const d = engine.nextWitherKill(rng, looting, version);
      const actual = '' + d.coal + d.bone + d.skull;
      const want = expected.slice(i * 3, i * 3 + 3);
      if (actual !== want) {
        assert.fail([seed, looting, version, 'kill ' + (i + 1), actual, want].join(' '));
      }
    }
  }
});

// Minimal NBT writer with the layout of a real 26.3 random_sequences.dat.
function sequencesFile(states) {
  const str = (s) => {
    const b = Buffer.alloc(2 + s.length);
    b.writeUInt16BE(s.length);
    b.write(s, 2, 'latin1');
    return b;
  };
  const int = (n) => {
    const b = Buffer.alloc(4);
    b.writeInt32BE(n);
    return b;
  };
  const tag = (type, name, ...payload) => Buffer.concat([Buffer.from([type]), str(name), ...payload]);
  const end = Buffer.from([0]);
  const entries = Object.entries(states).map(([id, longs]) => {
    const body = Buffer.alloc(8 * longs.length);
    longs.forEach((v, i) => body.writeBigInt64BE(BigInt.asIntN(64, v), 8 * i));
    return tag(10, id, tag(12, 'source', int(longs.length), body), end);
  });
  return Buffer.concat([
    tag(10, ''),
    tag(3, 'DataVersion', int(5023)),
    tag(10, 'data', tag(3, 'salt', int(0)), tag(10, 'sequences', ...entries, end), end),
    end
  ]);
}

test('saved sequence states continue exactly where the seeded sequence was', () => {
  const ender = engine.createRng(SEED_GAME_CHECKED);
  for (let i = 0; i < 17; i++) ender.nextLong();
  const wither = engine.createWitherRng(SEED_GAME_CHECKED);
  for (let i = 0; i < 34; i++) wither.nextLong();
  const parsed = engine.parseRandomSequences(sequencesFile({
    'minecraft:entities/enderman': ender.getState(),
    'minecraft:entities/wither_skeleton': wither.getState()
  }));
  assert.equal(parsed.dataVersion, 5023);
  const drops = (rows) => rows.map(({ kill, ...drop }) => drop);

  const state = parsed.sequences.get(engine.SEQ_ID);
  const seeded = { seed: SEED_GAME_CHECKED, looting: 3, ...past(7, 5) };
  const saved = { state, looting: 3, ...past(0, 0) };
  const table = engine.buildTable({ ...saved, count: 50 });
  assert.equal(table.rows[0].kill, 1);
  assert.deepEqual(drops(table.rows), drops(engine.buildTable({ ...seeded, count: 50 }).rows));
  assert.equal(
    engine.searchPearls({ ...saved, target: 40 }).searched,
    engine.searchPearls({ ...seeded, target: 40 }).searched
  );
  assert.equal(
    engine.searchDryRun({ ...saved, target: 3 }).searched,
    engine.searchDryRun({ ...seeded, target: 3 }).searched
  );
  // Kills made after the save still advance the saved state.
  assert.deepEqual(
    drops(engine.buildTable({ ...saved, ...past(1, 2), count: 20 }).rows),
    drops(engine.buildTable({ ...seeded, ...past(8, 7), count: 20 }).rows)
  );

  const witherState = parsed.sequences.get(engine.WITHER_SEQ_ID);
  assert.deepEqual(
    drops(engine.buildWitherTable({ state: witherState, looting: 0, count: 50 }).rows),
    drops(engine.buildWitherTable({
      seed: SEED_GAME_CHECKED, looting: 0, ...past(5, 3), pastNonPlayer: 2, count: 50
    }).rows)
  );
});

test('parseRandomSequences rejects damaged and unrelated files', () => {
  const good = sequencesFile({ 'minecraft:entities/enderman': [1n, 2n] });
  assert.equal(engine.parseRandomSequences(good).sequences.size, 1);
  assert.equal(engine.parseRandomSequences(sequencesFile({})).sequences.size, 0);
  for (let n = 0; n < good.length; n++) {
    assert.throws(() => engine.parseRandomSequences(good.subarray(0, n)), RangeError, 'cut at ' + n);
  }
  assert.throws(() => engine.parseRandomSequences(Buffer.from('hello')), RangeError);
  assert.throws(() => engine.parseRandomSequences(Buffer.from([10, 0, 0, 0])), /no random sequences/);
  assert.throws(() => engine.parseRandomSequences(sequencesFile({ x: [1n] })), RangeError);
  assert.throws(() => engine.parseRandomSequences(sequencesFile({ x: [0n, 0n] })), RangeError);
  assert.throws(() => engine.createStateRng([0n, 0n]), RangeError);
});

// Drops for a list of Looting levels, starting after `offset` raw calls.
function observe(mob, seed, offset, lootings) {
  const wither = mob === 'wither';
  const rng = wither ? engine.createWitherRng(seed) : engine.createRng(seed);
  for (let i = 0; i < offset; i++) rng.nextLong();
  const kills = lootings.map((looting) =>
    wither
      ? { looting, ...engine.nextWitherKill(rng, looting) }
      : { looting, pearls: engine.nextKill(rng, looting) }
  );
  return { kills, rng };
}

test('position finder recovers hidden offsets and continues from them', () => {
  const calls = { enderman: [1, 2], wither: [3, 5] };
  for (const mob of ['enderman', 'wither']) {
    for (const offset of [0, 1, 4321, 77777, 100000]) {
      const lootings = Array.from({ length: 30 }, (_, i) => [0, 0, 3, 1, 2][i % 5]);
      const { kills, rng } = observe(mob, SEED_12345, offset, lootings);
      const found = engine.findPosition({ mob, seed: SEED_12345, kills });
      const used = lootings.reduce((sum, l) => sum + calls[mob][l ? 1 : 0], 0);
      assert.equal(found.maxStart, 100000);
      assert.equal(found.matchCount, 1);
      assert.deepEqual(found.matches, [{ start: offset, end: offset + used }]);
      assert.deepEqual(found.endState, rng.getState());
    }
  }
});

test('position finder lists every match, as a direct replay does', () => {
  for (const mob of ['enderman', 'wither']) {
    const lootings = mob === 'wither' ? [0] : [0, 3, 0]; // few enough to stay ambiguous
    const { kills } = observe(mob, SEED_GAME_CHECKED, 1234, lootings);
    const expected = [];
    for (let start = 0; start <= 2000; start++) {
      const replay = observe(mob, SEED_GAME_CHECKED, start, lootings).kills;
      if (JSON.stringify(replay) === JSON.stringify(kills)) expected.push(start);
    }
    const found = engine.findPosition({ mob, seed: SEED_GAME_CHECKED, kills, maxStart: 2000 });
    assert.ok(expected.length > 1);
    assert.equal(found.matchCount, expected.length);
    assert.deepEqual(found.matches.map((m) => m.start), expected);
    assert.equal(found.endState, null);
  }
});

test('position finder: no match, limits, saved state, progress and validation', () => {
  const lootings = Array(30).fill(3);
  const { kills } = observe('enderman', SEED_12345, 500, lootings);
  const base = { mob: 'enderman', seed: SEED_12345, kills };
  assert.equal(engine.findPosition({ ...base, maxStart: 499 }).matchCount, 0);
  assert.equal(engine.findPosition({ ...base, maxStart: 500 }).matchCount, 1);
  assert.equal(engine.findPosition({ ...base, seed: '0' }).matchCount, 0);
  assert.equal(
    engine.findPosition({ ...base, kills: [{ looting: 0, pearls: 4 }] }).matchCount,
    0,
    'a hand kill cannot drop 4 pearls'
  );

  const rng = engine.createRng(SEED_12345);
  for (let i = 0; i < 200; i++) rng.nextLong();
  const fromState = engine.findPosition({ mob: 'enderman', state: rng.getState(), kills, maxStart: 1000 });
  assert.deepEqual(fromState.matches, [{ start: 300, end: 360 }]);

  const many = engine.findPosition({ ...base, kills: [{ looting: 0, pearls: 1 }] });
  assert.ok(many.matchCount > 40000);
  assert.equal(many.matches.length, 1000);

  const events = [];
  engine.findPosition({ ...base, maxStart: 999, onProgress: (p) => events.push(p) });
  assert.deepEqual(events[events.length - 1], { phase: 'search', done: 1000, total: 1000 });

  assert.throws(() => engine.findPosition({ ...base, kills: [] }), RangeError);
  assert.throws(() => engine.findPosition({ ...base, mob: 'cow' }), RangeError);
  assert.throws(() => engine.findPosition({ ...base, maxStart: -1 }), RangeError);
  assert.throws(() => engine.findPosition({ ...base, maxStart: engine.MAX_FIND_LIMIT + 1 }), RangeError);
  assert.throws(() => engine.findPosition({ ...base, kills: [{ looting: 0 }] }), RangeError);
});

test('planner spec vectors: pearls, and skulls with non-player deaths', () => {
  for (const [target, best, looting, hand] of [[12, 6, 7, 17], [16, 8, 9, 25], [64, 28, 28, 113]]) {
    const plan = engine.planRoute({ mob: 'enderman', seed: SEED_GAME_CHECKED, ...past(0, 0), target });
    assert.equal(plan.kills, best);
    assert.equal(plan.lootingOnlyKills, looting);
    assert.equal(plan.handOnlyKills, hand);
    assert.ok(plan.total >= target);
  }
  const deaths = planSkulls({ seed: SEED_GAME_CHECKED, target: 3, allowNonPlayer: true });
  assert.equal(deaths.kills, 16);
  assert.equal(planSkulls({ seed: SEED_GAME_CHECKED, target: 3 }).kills, 17);
});

test('planned routes replay exactly, from past kills and from a saved state', () => {
  for (const mob of ['enderman', 'wither']) {
    const wither = mob === 'wither';
    const make = () => (wither ? engine.createWitherRng(SEED_12345) : engine.createRng(SEED_12345));
    const start = { ...past(4, 3), ...(wither ? { pastNonPlayer: 2 } : {}) };
    const target = wither ? 12 : 200;
    const plan = engine.planRoute({ mob, seed: SEED_12345, ...start, target, allowNonPlayer: wither });
    const rng = make();
    for (let i = 0; i < plan.advanceCalls; i++) rng.nextLong();
    const fromState = engine.planRoute({
      mob, state: rng.getState(), ...past(0, 0), target, allowNonPlayer: wither
    });
    assert.deepEqual(fromState.plan.map((s) => s.mode), plan.plan.map((s) => s.mode));
    let total = 0;
    for (const step of plan.plan) {
      const drop = !wither
        ? { pearls: engine.nextKill(rng, step.looting) }
        : step.mode === 'nonPlayer'
          ? engine.nextWitherNonPlayerDeath(rng)
          : engine.nextWitherKill(rng, step.looting);
      for (const key of Object.keys(drop)) assert.equal(step[key], drop[key]);
      total += wither ? drop.skull : drop.pearls;
      assert.equal(step.total, total);
    }
    assert.ok(total >= target);
    assert.equal(plan.plan[0].kill, plan.pastKills + 1);
  }
});

test('planner matches brute force for fewest deaths and fewest switches', () => {
  function brute(mob, seed, offset, target, allowNonPlayer) {
    const wither = mob === 'wither';
    const raw = wither ? engine.createWitherRng(seed) : engine.createRng(seed);
    for (let i = 0; i < offset; i++) raw.nextLong();
    const memo = new Map();
    const roll = (state, mode) => {
      const key = state.join() + mode;
      if (!memo.has(key)) {
        const rng = engine.createStateRng(state);
        const looting = mode === 'L' ? 3 : 0;
        const got = !wither
          ? engine.nextKill(rng, looting)
          : mode === 'N'
            ? engine.nextWitherNonPlayerDeath(rng).skull
            : engine.nextWitherKill(rng, looting).skull;
        memo.set(key, [got, rng.getState()]);
      }
      return memo.get(key);
    };
    const modes = allowNonPlayer ? ['H', 'L', 'N'] : ['H', 'L'];
    for (let depth = 1; depth <= (allowNonPlayer ? 8 : 11); depth++) {
      let best = null;
      const walk = (state, left, got, held, switches, others) => {
        if (left === 0) {
          const cost = switches * 100 + others;
          if (got >= target && (best === null || cost < best)) best = cost;
          return;
        }
        for (const mode of modes) {
          const [n, next] = roll(state, mode);
          if (mode === 'N') walk(next, left - 1, got + n, held, switches, others + 1);
          else walk(next, left - 1, got + n, mode, switches + (held && held !== mode ? 1 : 0), others);
        }
      };
      walk(raw.getState(), depth, 0, null, 0, 0);
      if (best !== null) return { kills: depth, switches: Math.floor(best / 100), others: best % 100 };
    }
    return null;
  }
  let compared = 0;
  for (let n = 0; n < 40; n++) {
    const seed = String(n * 7919 - 100000);
    for (const [mob, target, allow] of [
      ['enderman', 5 + (n % 16), false],
      ['wither', 1, false],
      ['wither', 1, true],
      ['wither', 2, false]
    ]) {
      const want = brute(mob, seed, n, target, allow);
      if (!want) continue;
      const got = engine.planRoute({
        mob,
        seed,
        ...(mob === 'wither' ? { pastNonPlayer: 0 } : {}),
        ...past(0, 0),
        state: (() => {
          const rng = mob === 'wither' ? engine.createWitherRng(seed) : engine.createRng(seed);
          for (let i = 0; i < n; i++) rng.nextLong();
          return rng.getState();
        })(),
        target,
        allowNonPlayer: allow
      });
      const others = got.plan.filter((s) => s.mode === 'nonPlayer').length;
      assert.deepEqual({ kills: got.kills, switches: got.switches, others }, want, [mob, seed, target, allow].join());
      compared += 1;
    }
  }
  assert.ok(compared > 70, 'compared ' + compared);
});

test('tables report the kill that reaches the target, beyond the rows shown', () => {
  const ender = (o) => engine.buildTable({ seed: SEED_12345, looting: 3, ...past(0, 0), count: 1, ...o });
  assert.equal(ender({ target: 16 }).targetKill, 9);
  assert.equal(ender({ target: 16, count: 50 }).targetKill, 9);
  assert.equal(ender({}).targetKill, null);
  assert.equal(ender({ target: 16, ...past(0, 9) }).targetKill, 16);
  assert.equal(ender({ target: 9007199254740991 }).targetKill, null);
  assert.throws(() => ender({ target: 0 }), RangeError);
  for (const [looting, kill] of [[0, 74], [3, 68]]) {
    assert.equal(
      engine.buildWitherTable({ seed: SEED_GAME_CHECKED, looting, count: 5, target: 3 }).targetKill,
      kill
    );
  }
});

test('blaze rods match the Python rolls on the blaze sequence over 100,000 kills', () => {
  const python = findPython();
  const count = 100000;
  for (const seed of ['0', '-1', '9223372036854775807', '-9223372036854775808', SEED_12345]) {
    for (const looting of [0, 3]) {
      const rng = engine.createBlazeRng(seed);
      const actual = Array.from({ length: count }, () => engine.nextKill(rng, looting));
      assert.ok(
        actual.join('') === pythonKills(python, seed, looting, count, engine.BLAZE_SEQ_ID).join(''),
        'seed ' + seed + ' Looting ' + looting
      );
    }
  }
});

test('blaze table, planner and position finder use the blaze sequence', () => {
  const roll = (rng, looting, n) => Array.from({ length: n }, () => engine.nextKill(rng, looting));
  const expected = roll(engine.createBlazeRng(SEED_12345), 3, 30);
  const table = engine.buildTable({ mob: 'blaze', seed: SEED_12345, looting: 3, ...past(0, 0), count: 30, target: 16 });
  assert.deepEqual(table.rows.map((r) => r.rods), expected);
  assert.notDeepEqual(expected, pearlsFor(SEED_12345, 3, 30));
  let total = 0;
  assert.equal(table.targetKill, expected.findIndex((n) => (total += n) >= 16) + 1);

  const plan = engine.planRoute({ mob: 'blaze', seed: SEED_12345, ...past(2, 1), target: 40 });
  const rng = engine.createBlazeRng(SEED_12345);
  for (let i = 0; i < 4; i++) rng.nextLong();
  for (const step of plan.plan) assert.equal(step.rods, engine.nextKill(rng, step.looting));
  assert.ok(plan.total >= 40);
  assert.ok(plan.kills <= Math.min(plan.handOnlyKills, plan.lootingOnlyKills));

  const hidden = engine.createBlazeRng(SEED_12345);
  for (let i = 0; i < 4321; i++) hidden.nextLong();
  const kills = roll(hidden, 3, 20).map((rods) => ({ looting: 3, rods }));
  const found = engine.findPosition({ mob: 'blaze', seed: SEED_12345, kills });
  assert.deepEqual(found.matches, [{ start: 4321, end: 4361 }]);
  assert.deepEqual(found.endState, hidden.getState());
});
