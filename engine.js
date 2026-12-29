// drop stuff for 1.20+
// runs in browser, worker and node tests so dont split it
// blaze only rolls if a player kills it
function EndermanEngine() {
  'use strict';

  var MASK64 = 0xFFFFFFFFFFFFFFFFn;
  var LOW32 = 0xFFFFFFFFn;
  var TWO32 = 0x100000000n;
  var GOLDEN = 0x9E3779B97F4A7C15n;
  var SILVER = 0x6A09E667F3BCC909n;
  var FLOAT_SCALE = 2 ** -24;

  var ENDERMAN_SEQ_ID = 'minecraft:entities/enderman';
  var WITHER_SEQ_ID = 'minecraft:entities/wither_skeleton';
  var BLAZE_SEQ_ID = 'minecraft:entities/blaze';

  // MD5("minecraft:entities/enderman") = a6dd84b6981b34144bec48c8de2830b3
  // first 8 bytes big-endian, then last 8 bytes big-endian.
  var ENDERMAN_MD_LO = 0xA6DD84B6981B3414n;
  var ENDERMAN_MD_HI = 0x4BEC48C8DE2830B3n;

  // MD5("minecraft:entities/blaze") = a9ec152f9c889472cb9b0580c2b91a9e
  var BLAZE_MD_LO = 0xA9EC152F9C889472n;
  var BLAZE_MD_HI = 0xCB9B0580C2B91A9En;

  // MD5("minecraft:entities/wither_skeleton") = 5a9fe82fe5b3dea944ac0b3acb5ebf34
  var WITHER_MD_LO = 0x5A9FE82FE5B3DEA9n;
  var WITHER_MD_HI = 0x44AC0B3ACB5EBF34n;

  var VERSIONS = ['1.20-pre1', '1.20-pre3', '1.20', '1.21+'];
  var DEFAULT_VERSION = '1.21+';

  var MIN_SEED = -(1n << 63n);
  var MAX_SEED = (1n << 63n) - 1n;
  var MAX_SAFE = 9007199254740991;
  var DEFAULT_MAX_KILLS = 1000000;
  var DEFAULT_PLANNER_MAX_KILLS = 5000; // also the maximum: memory grows with its square
  var DEFAULT_FIND_LIMIT = 100000;
  var MAX_FIND_LIMIT = 10000000;
  var MAX_FIND_KILLS = 1000;
  var MAX_FIND_MATCHES = 1000;
  var MAX_TABLE_ROWS = 10000;
  var MAX_LOOTING = 3;
  var SEED_ERROR =
    'Seed must be a whole number from -9223372036854775808 to 9223372036854775807.';

  //ws skull pool constants (float32), as in wither_skeleton_rng.py.
  var WITHER_BASE_CHANCE = Math.fround(0.025);
  var WITHER_LOOTING_BASE_CHANCE = Math.fround(0.035);
  var WITHER_LOOTING_MULTIPLIER = Math.fround(0.01);

  function rotl(x, k) {
    return ((x << k) | (x >> (64n - k))) & MASK64;
  }

  function mix13(z) {
    z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & MASK64;
    z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & MASK64;
    return z ^ (z >> 31n);
  }

  function parseSeed(text) {
    if (typeof text !== 'string') {
      throw new RangeError(SEED_ERROR);
    }
    var trimmed = text.trim();
    if (!/^[+-]?[0-9]+$/.test(trimmed)) {
      throw new RangeError(SEED_ERROR);
    }
    var value;
    try {
      value = BigInt(trimmed);
    } catch (err) {
      throw new RangeError(SEED_ERROR);
    }
    if (value < MIN_SEED || value > MAX_SEED) {
      throw new RangeError(SEED_ERROR);
    }
    return value;
  }

  function resolveSeed(seed) {
    if (typeof seed === 'bigint') {
      if (seed < MIN_SEED || seed > MAX_SEED) {
        throw new RangeError(SEED_ERROR);
      }
      return seed;
    }
    if (typeof seed === 'string') {
      return parseSeed(seed);
    }
    //reject Number: seeds must never pass through floating point.
    throw new RangeError(SEED_ERROR);
  }

  function parseInteger(value, name, min, max) {
    var label = name || 'Value';
    var big;
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) {
        throw new RangeError(label + ' must be a whole number from ' + min + ' to ' + max + '.');
      }
      big = BigInt(value);
    } else if (typeof value === 'bigint') {
      big = value;
    } else if (typeof value === 'string') {
      var trimmed = value.trim();
      if (!/^[+-]?[0-9]+$/.test(trimmed)) {
        throw new RangeError(label + ' must be a whole number from ' + min + ' to ' + max + '.');
      }
      big = BigInt(trimmed);
    } else {
      throw new RangeError(label + ' must be a whole number from ' + min + ' to ' + max + '.');
    }
    if (big < BigInt(min) || big > BigInt(max)) {
      throw new RangeError(label + ' must be a whole number from ' + min + ' to ' + max + '.');
    }
    return Number(big);
  }

  function resolveVersion(version) {
    if (version == null) {
      return DEFAULT_VERSION;
    }
    if (typeof version !== 'string' || VERSIONS.indexOf(version) === -1) {
      throw new RangeError('Version must be one of: ' + VERSIONS.join(', ') + '.');
    }
    return version;
  }

  function createSequenceRng(seed, mdLo, mdHi, version) {
    var worldSeed = resolveSeed(seed);
    var ver = resolveVersion(version);
    var lo = ((worldSeed & MASK64) ^ SILVER) & MASK64;
    var hi = (lo + GOLDEN) & MASK64;
    var s0;
    var s1;
    if (ver === '1.20-pre1' || ver === '1.20-pre3') {
      //older snapshots mixed before XORing the sequence ID.
      s0 = (mix13(lo) ^ mdLo) & MASK64;
      s1 = (mix13(hi) ^ mdHi) & MASK64;
    } else {
      //1.20-pre5+ (including stable 1.20 and 1.21+): XOR, then mix.
      s0 = mix13(lo ^ mdLo);
      s1 = mix13(hi ^ mdHi);
    }
    if ((s0 | s1) === 0n) {
      s0 = GOLDEN;
      s1 = SILVER;
    }
    var rng = createStateRng([s0, s1]);
    if (ver === '1.20-pre3') {
      rng.nextLong();
    }
    return rng;
  }

  //continue from a saved [s0, s1] state (signed or unsigned BigInts).
  function createStateRng(state) {
    if (
      !state || state.length !== 2 ||
      typeof state[0] !== 'bigint' || typeof state[1] !== 'bigint'
    ) {
      throw new RangeError('A saved sequence state must be two 64-bit numbers.');
    }
    var s0 = state[0] & MASK64;
    var s1 = state[1] & MASK64;
    if ((s0 | s1) === 0n) {
      throw new RangeError('A saved sequence state cannot be all zeros.');
    }

    function nextLong() {
      var a = s0;
      var b = s1;
      var out = (rotl((a + b) & MASK64, 17n) + a) & MASK64;
      var x = b ^ a;
      s0 = rotl(a, 49n) ^ x ^ ((x << 21n) & MASK64);
      s1 = rotl(x, 28n);
      return out;
    }

    function nextInt(bound) {
      if (typeof bound !== 'number' || !Number.isInteger(bound) || bound < 1 || bound > 0x7FFFFFFF) {
        throw new RangeError('nextInt bound must be an integer from 1 to 2147483647.');
      }
      var b = BigInt(bound);
      var m = (nextLong() & LOW32) * b;
      if ((m & LOW32) < b) {
        var threshold = (TWO32 - b) % b;
        while ((m & LOW32) < threshold) {
          m = (nextLong() & LOW32) * b;
        }
      }
      return Number(m >> 32n);
    }

    function nextFloat() {
      return Number(nextLong() >> 40n) * FLOAT_SCALE;
    }

    function getState() {
      return [s0, s1];
    }

    return { nextLong: nextLong, nextInt: nextInt, nextFloat: nextFloat, getState: getState };
  }

  //red an uncompressed random_sequences.dat (big-endian NBT):
  //   { DataVersion, data: { salt, sequences: { <id>: { source: [L; s0, s1] } } } }
  //return { dataVersion, sequences } with sequences as a Map of id -> [s0, s1].
  function parseRandomSequences(bytes) {
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var pos = 0;

    function take(n) {
      if (n < 0 || pos + n > view.byteLength) {
        throw new RangeError('truncated');
      }
      var at = pos;
      pos += n;
      return at;
    }
    //names and ids here are ASCII, so bytes map directly to characters.
    function readString() {
      var length = view.getUint16(take(2));
      var at = take(length);
      var out = '';
      for (var i = 0; i < length; i++) {
        out += String.fromCharCode(view.getUint8(at + i));
      }
      return out;
    }
    function readPayload(tag, depth) {
      var i;
      var n;
      var out;
      if (depth > 64) {
        throw new RangeError('nested too deeply');
      }
      switch (tag) {
        case 1: return view.getInt8(take(1));
        case 2: return view.getInt16(take(2));
        case 3: return view.getInt32(take(4));
        case 4: return view.getBigInt64(take(8));
        case 5: return view.getFloat32(take(4));
        case 6: return view.getFloat64(take(8));
        case 7: take(view.getInt32(take(4))); return null;
        case 8: return readString();
        case 9:
          var itemTag = view.getUint8(take(1));
          n = view.getInt32(take(4));
          if (n > 0 && itemTag === 0) {
            throw new RangeError('bad list');
          }
          out = [];
          for (i = 0; i < n; i++) {
            out.push(readPayload(itemTag, depth + 1));
          }
          return out;
        case 10:
          out = new Map();
          for (;;) {
            var childTag = view.getUint8(take(1));
            if (childTag === 0) {
              return out;
            }
            var name = readString();
            out.set(name, readPayload(childTag, depth + 1));
          }
        case 11: take(4 * view.getInt32(take(4))); return null;
        case 12:
          n = view.getInt32(take(4));
          var at = take(8 * n);
          out = [];
          for (i = 0; i < n; i++) {
            out.push(view.getBigUint64(at + 8 * i));
          }
          return out;
        default: throw new RangeError('unknown tag ' + tag);
      }
    }

    var root;
    try {
      if (view.getUint8(take(1)) !== 10) {
        throw new RangeError('no root compound');
      }
      readString();
      root = readPayload(10, 0);
    } catch (err) {
      throw new RangeError('This file is not valid NBT data (' + err.message + ').');
    }
    var data = root.get('data');
    var saved = data instanceof Map ? data.get('sequences') : null;
    if (!(saved instanceof Map)) {
      throw new RangeError('This file has no random sequences. Choose random_sequences.dat.');
    }
    var sequences = new Map();
    saved.forEach(function (entry, id) {
      var source = entry instanceof Map ? entry.get('source') : null;
      if (
        !Array.isArray(source) || source.length !== 2 ||
        typeof source[0] !== 'bigint' || typeof source[1] !== 'bigint' ||
        (source[0] | source[1]) === 0n
      ) {
        throw new RangeError('Unexpected saved state for ' + id + '.');
      }
      sequences.set(id, source);
    });
    var dataVersion = root.get('DataVersion');
    return {
      dataVersion: typeof dataVersion === 'number' ? dataVersion : null,
      sequences: sequences
    };
  }

  function createRng(seed, version) {
    return createSequenceRng(seed, ENDERMAN_MD_LO, ENDERMAN_MD_HI, version);
  }

  function createBlazeRng(seed, version) {
    return createSequenceRng(seed, BLAZE_MD_LO, BLAZE_MD_HI, version);
  }

  //mobs with a single drop, rolled by nextKill, and the name of that drop.
  var DROP_KEYS = { enderman: 'pearls', blaze: 'rods' };

  function resolveMob(mob) {
    if (mob !== 'wither' && !Object.prototype.hasOwnProperty.call(DROP_KEYS, mob)) {
      throw new RangeError('Mob must be enderman, blaze or wither.');
    }
    return mob;
  }

  function createMobRng(mob, seed, version) {
    return mob === 'wither'
      ? createWitherRng(seed, version)
      : mob === 'blaze' ? createBlazeRng(seed, version) : createRng(seed, version);
  }

  function createWitherRng(seed, version) {
    return createSequenceRng(seed, WITHER_MD_LO, WITHER_MD_HI, version);
  }

  // 1 enderman death, or 1 blaze killed by a player. every kill consumes nextInt(2). only Looting > 0 consumes the extra nextFloat().

  function nextKill(rng, looting) {
    var pearls = rng.nextInt(2);
    if (looting > 0) {
      pearls += Math.floor(Math.fround(looting * rng.nextFloat()) + 0.5);
    }
    return pearls;
  }

  function witherSkullChance(looting, version) {
    var level = parseInteger(looting, 'Looting', 0, MAX_LOOTING);
    var ver = resolveVersion(version);
    if (level === 0) {
      return WITHER_BASE_CHANCE;
    }
    if (ver === '1.21+') {
      //enchantment value: base + per_level_above_first * (level - 1).
      return Math.fround(
        WITHER_LOOTING_BASE_CHANCE + Math.fround(WITHER_LOOTING_MULTIPLIER * (level - 1))
      );
    }
    //pre 1.21 if anyone still plaus this shit: chance + (float)looting * lootingMultiplier.
    return Math.fround(
      WITHER_BASE_CHANCE + Math.fround(level * WITHER_LOOTING_MULTIPLIER)
    );
  }

  function witherKillCalls(looting) {
    var level = parseInteger(looting, 'Looting', 0, MAX_LOOTING);
    return level > 0 ? 5 : 3;
  }

  //coal, bone, skull. dont reorder 
  //no looting = 3 rolls, looting = 5, thats what the wiki says
  function nextWitherKill(rng, looting, version) {
    var level = parseInteger(looting, 'Looting', 0, MAX_LOOTING);
    var coal = rng.nextInt(3) - 1;
    if (coal < 0) {
      coal = 0;
    }
    if (level > 0) {
      coal += Math.floor(Math.fround(level * rng.nextFloat()) + 0.5);
    }
    var bone = rng.nextInt(3);
    if (level > 0) {
      bone += Math.floor(Math.fround(level * rng.nextFloat()) + 0.5);
    }
    var skull = rng.nextFloat() < witherSkullChance(level, version) ? 1 : 0;
    return { coal: coal, bone: bone, skull: skull };
  }

  //ws death not caused by a player, without Looting: coal and bone counts only, 2 calls, and never a skull.
  function nextWitherNonPlayerDeath(rng) {
    var coal = Math.max(rng.nextInt(3) - 1, 0);
    return { coal: coal, bone: rng.nextInt(3), skull: 0 };
  }

  // raw calls generated once from source and replayed from any position. nextInt uses the low 32 bits and nextFloat the top 24. products stay below 2 to the power of 53, so plain numbers are exact her.
  function createTape(source, capacity) {
    var lows = new Uint32Array(capacity);
    var tops = new Uint32Array(capacity);
    var filled = 0;
    var cursor = 0;
    function nextIndex() {
      while (filled <= cursor) {
        var raw = source.nextLong();
        lows[filled] = Number(raw & LOW32);
        tops[filled] = Number(raw >> 40n);
        filled += 1;
      }
      return cursor++;
    }
    return {
      seek: function (position) {
        cursor = position;
      },
      position: function () {
        return cursor;
      },
      nextInt: function (bound) {
        var m = lows[nextIndex()] * bound;
        if (m % 4294967296 < bound) {
          var threshold = (4294967296 - bound) % bound;
          while (m % 4294967296 < threshold) {
            m = lows[nextIndex()] * bound;
          }
        }
        return Math.floor(m / 4294967296);
      },
      nextFloat: function () {
        return tops[nextIndex()] * FLOAT_SCALE;
      }
    };
  }

  function progressStep(total) {
    return Math.max(1, Math.ceil(total / 200));
  }

  //past kill without Looting consumed nextInt(2): 1 nextLong() call.
  //past kill with any Looting level consumed nextInt(2) then nextFloat(): 2 nextLong() calls, whatever the looting level was and whatever looting level is selected now.

  function advanceRng(rng, calls, onProgress) {
    if (calls <= 0) {
      return;
    }
    var step = progressStep(calls);
    var nextReport = step;
    for (var i = 1; i <= calls; i++) {
      rng.nextLong();
      if (onProgress && i === nextReport) {
        onProgress({ phase: 'advance', done: i, total: calls });
        nextReport += step;
      }
    }
  }

  function parsePastKills(opts) {
    var pastWithoutLooting = parseInteger(
      opts.pastWithoutLooting,
      'Past kills without Looting',
      0,
      MAX_SAFE
    );
    var pastWithLooting = parseInteger(
      opts.pastWithLooting,
      'Past kills with Looting',
      0,
      MAX_SAFE
    );
    if (pastWithoutLooting > MAX_SAFE - pastWithLooting) {
      throw new RangeError('Past kills total is too large to number exactly.');
    }
    var advanceBig = BigInt(pastWithoutLooting) + 2n * BigInt(pastWithLooting);
    if (advanceBig > BigInt(MAX_SAFE)) {
      throw new RangeError('Past kills would advance the RNG too far to compute exactly.');
    }
    return {
      pastWithoutLooting: pastWithoutLooting,
      pastWithLooting: pastWithLooting,
      pastKills: pastWithoutLooting + pastWithLooting,
      advanceCalls: Number(advanceBig)
    };
  }

  //no looting = 3 calls, looting = 5
  //not your kill = 2 calls, no skull, fuck you
  function parseWitherPastKills(opts) {
    var pastNonPlayer = parseInteger(
      opts.pastNonPlayer == null ? 0 : opts.pastNonPlayer,
      'Past deaths not caused by a player',
      0,
      MAX_SAFE
    );
    var pastWithoutLooting = parseInteger(
      opts.pastWithoutLooting == null ? 0 : opts.pastWithoutLooting,
      'Past kills without Looting',
      0,
      MAX_SAFE
    );
    var pastWithLooting = parseInteger(
      opts.pastWithLooting == null ? 0 : opts.pastWithLooting,
      'Past kills with Looting',
      0,
      MAX_SAFE
    );
    var pastBig = BigInt(pastWithoutLooting) + BigInt(pastWithLooting) + BigInt(pastNonPlayer);
    if (pastBig > BigInt(MAX_SAFE)) {
      throw new RangeError('Past kills total is too large to number exactly.');
    }
    var advanceBig =
      3n * BigInt(pastWithoutLooting) + 5n * BigInt(pastWithLooting) + 2n * BigInt(pastNonPlayer);
    if (advanceBig > BigInt(MAX_SAFE)) {
      throw new RangeError('Past kills would advance the RNG too far to compute exactly.');
    }
    return {
      pastWithoutLooting: pastWithoutLooting,
      pastWithLooting: pastWithLooting,
      pastNonPlayer: pastNonPlayer,
      pastKills: Number(pastBig),
      advanceCalls: Number(advanceBig)
    };
  }

  //keeps rolling past the rows shown until the running total reaches target.
  // return the absolute kill number, or null if it takes over DEFAULT_MAX_KILLS kills.
  function findTargetKill(target, rows, key, pastKills, rollOne) {
    var total = 0;
    for (var i = 0; i < DEFAULT_MAX_KILLS; i++) {
      total += i < rows.length ? rows[i][key] : rollOne();
      if (total >= target) {
        return pastKills + i + 1;
      }
    }
    return null;
  }

  function parseTarget(opts) {
    return opts.target == null ? null : parseInteger(opts.target, 'Target', 1, MAX_SAFE);
  }

  function buildTable(options) {
    var opts = options || {};
    var mob = opts.mob === 'blaze' ? 'blaze' : 'enderman';
    var key = DROP_KEYS[mob];
    var seed = opts.state ? null : resolveSeed(opts.seed);
    var looting = parseInteger(opts.looting, 'Looting', 0, MAX_LOOTING);
    var past = parsePastKills(opts);
    var count = parseInteger(opts.count, 'Kills to show', 1, MAX_TABLE_ROWS);
    if (past.pastKills > MAX_SAFE - count) {
      throw new RangeError('Kill numbers are too large to show exactly.');
    }
    var target = parseTarget(opts);
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

    var rng = opts.state ? createStateRng(opts.state) : createMobRng(mob, seed);
    advanceRng(rng, past.advanceCalls, onProgress);

    var rows = [];
    var total = 0;
    for (var i = 1; i <= count; i++) {
      var row = { kill: past.pastKills + i };
      row[key] = nextKill(rng, looting);
      total += row[key];
      row.total = total;
      rows.push(row);
    }
    var targetKill = target === null ? null : findTargetKill(target, rows, key, past.pastKills, function () {
      return nextKill(rng, looting);
    });
    return {
      rows: rows,
      target: target,
      targetKill: targetKill,
      total: total,
      count: count,
      looting: looting,
      pastWithoutLooting: past.pastWithoutLooting,
      pastWithLooting: past.pastWithLooting,
      pastKills: past.pastKills,
      advanceCalls: past.advanceCalls,
      firstKill: past.pastKills + 1,
      lastKill: past.pastKills + count
    };
  }

  function buildWitherTable(options) {
    var opts = options || {};
    var seed = opts.state ? null : resolveSeed(opts.seed);
    var version = resolveVersion(opts.version);
    var looting = parseInteger(opts.looting, 'Looting', 0, MAX_LOOTING);
    var past = parseWitherPastKills(opts);
    var count = parseInteger(opts.count, 'Kills to show', 1, MAX_TABLE_ROWS);
    if (past.pastKills > MAX_SAFE - count) {
      throw new RangeError('Kill numbers are too large to show exactly.');
    }
    var target = parseTarget(opts);
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

    var rng = opts.state ? createStateRng(opts.state) : createWitherRng(seed, version);
    advanceRng(rng, past.advanceCalls, onProgress);

    var rows = [];
    var coalTotal = 0;
    var boneTotal = 0;
    var skullTotal = 0;
    for (var i = 1; i <= count; i++) {
      var drop = nextWitherKill(rng, looting, version);
      coalTotal += drop.coal;
      boneTotal += drop.bone;
      skullTotal += drop.skull;
      rows.push({
        kill: past.pastKills + i,
        coal: drop.coal,
        bone: drop.bone,
        skull: drop.skull,
        coalTotal: coalTotal,
        boneTotal: boneTotal,
        skullTotal: skullTotal
      });
    }
    var targetKill = target === null ? null : findTargetKill(target, rows, 'skull', past.pastKills, function () {
      return nextWitherKill(rng, looting, version).skull;
    });
    return {
      rows: rows,
      target: target,
      targetKill: targetKill,
      total: skullTotal,
      coalTotal: coalTotal,
      boneTotal: boneTotal,
      skullTotal: skullTotal,
      count: count,
      looting: looting,
      version: version,
      seqId: WITHER_SEQ_ID,
      pastNonPlayer: past.pastNonPlayer,
      pastWithoutLooting: past.pastWithoutLooting,
      pastWithLooting: past.pastWithLooting,
      pastKills: past.pastKills,
      advanceCalls: past.advanceCalls,
      firstKill: past.pastKills + 1,
      lastKill: past.pastKills + count
    };
  }

  //fewest kills to get what you want
  //tie = less switching, then less non player deaths (those arent a switch)
  function planRoute(options) {
    var opts = options || {};
    var mob = resolveMob(opts.mob);
    var wither = mob === 'wither';
    var seed = opts.state ? null : resolveSeed(opts.seed);
    var version = resolveVersion(opts.version);
    var past = wither ? parseWitherPastKills(opts) : parsePastKills(opts);
    var target = parseInteger(opts.target, 'Target', 1, MAX_SAFE);
    var maxKills = parseInteger(
      opts.maxKills == null ? DEFAULT_PLANNER_MAX_KILLS : opts.maxKills,
      'Kill limit',
      1,
      DEFAULT_PLANNER_MAX_KILLS
    );
    if (past.pastKills > MAX_SAFE - maxKills) {
      throw new RangeError('Past kills plus the kill limit is too large to number exactly.');
    }
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

    var choices = [
      { mode: 'hand', looting: 0, calls: wither ? 3 : 1 },
      { mode: 'looting', looting: 3, calls: wither ? 5 : 2 }
    ];
    if (wither && opts.allowNonPlayer) {
      choices.push({ mode: 'nonPlayer', looting: 0, calls: 2 });
    }
    var NON_PLAYER = 2;
    var result = {
      found: false,
      mob: opts.mob,
      target: target,
      kills: null,
      switches: null,
      plan: [],
      hitKills: [],
      relativeHitKills: [],
      total: 0,
      handOnlyKills: null,
      lootingOnlyKills: null,
      searchedKills: 0,
      maxKills: maxKills,
      pastKills: past.pastKills,
      advanceCalls: past.advanceCalls,
      endOffset: null,
      callsUsed: null
    };
    if (target > maxKills * (wither ? 1 : 4)) {
      return result;
    }

    var rng = opts.state
      ? createStateRng(opts.state)
      : createMobRng(mob, seed, version);
    advanceRng(rng, past.advanceCalls, onProgress);

    //what each choice gives, and where it leaves the sequence, from every position a route can reach.
    var minCalls = Math.min.apply(null, choices.map(function (c) { return c.calls; }));
    var maxCalls = choices[1].calls;
    var SLACK = 8; // room for nextInt redraws
    var positions = maxCalls * maxKills + SLACK + 1;
    var tape = createTape(rng, positions + 64);
    function roll(choice, position) {
      tape.seek(position);
      if (!wither) {
        var single = {};
        single[DROP_KEYS[mob]] = nextKill(tape, choice.looting);
        return single;
      }
      return choice.mode === 'nonPlayer'
        ? nextWitherNonPlayerDeath(tape)
        : nextWitherKill(tape, choice.looting, version);
    }
    choices.forEach(function (choice) {
      choice.amount = new Int8Array(positions);
      choice.next = new Int32Array(positions);
      for (var p = 0; p < positions; p++) {
        var drop = roll(choice, p);
        choice.amount[p] = wither ? drop.skull : drop[DROP_KEYS[mob]];
        choice.next[p] = tape.position();
      }
    });

    function countOnly(choice) {
      var got = 0;
      var p = 0;
      for (var k = 1; k <= maxKills; k++) {
        got += choice.amount[p];
        if (got >= target) {
          return k;
        }
        p = choice.next[p];
      }
      return null;
    }
    result.handOnlyKills = countOnly(choices[0]);
    result.lootingOnlyKills = countOnly(choices[1]);

    //forward -> layers[k][i] is the most drops after k deaths at position
    // k * minCalls + i, or -1 if unreachable. the first layer that reaches the target gives the fewest deaths.
    if (onProgress) {
      onProgress({ phase: 'search', done: 0, total: maxKills });
    }
    var step = progressStep(maxKills);
    var layers = [new Int16Array(SLACK + 1).fill(-1)];
    layers[0][0] = 0;
    var kills = 0;
    var k;
    var i;
    var c;
    while (kills === 0) {
      k = layers.length;
      if (k > maxKills) {
        result.searchedKills = maxKills;
        return result;
      }
      var prev = layers[k - 1];
      var cur = new Int16Array((maxCalls - minCalls) * k + SLACK + 1).fill(-1);
      var most = 0;
      for (i = 0; i < prev.length; i++) {
        if (prev[i] < 0) {
          continue;
        }
        var from = i + minCalls * (k - 1);
        for (c = 0; c < choices.length; c++) {
          var value = prev[i] + choices[c].amount[from];
          var at = choices[c].next[from] - minCalls * k;
          if (value > cur[at]) {
            cur[at] = value;
          }
          if (value > most) {
            most = value;
          }
        }
      }
      layers.push(cur);
      if (most >= target) {
        kills = k;
      }
      if (onProgress && k % step === 0) {
        onProgress({ phase: 'search', done: k, total: maxKills });
      }
    }

  //go backwards from the good endings, keep cheapest
    var nodes = new Map();
    layers[kills].forEach(function (best, index) {
      if (best >= target) {
        var end = index + minCalls * kills;
        nodes.set(end, { position: end, need: target, held: -1, cost: 0, choice: -1, after: null });
      }
    });
    function stepBack(node, layer, base, into) {
      for (var c = 0; c < choices.length; c++) {
        var choice = choices[c];
        for (var p = node.position - choice.calls; p >= base && p >= node.position - choice.calls - 2; p--) {
          if (choice.next[p] !== node.position) {
            continue;
          }
          var need = Math.max(0, node.need - choice.amount[p]);
          var best = layer[p - base];
          if (best === undefined || best < need) {
            continue;
          }
          var held = c === NON_PLAYER ? node.held : c;
          var cost = node.cost;
          if (c === NON_PLAYER) {
            cost += 1;
          } else if (node.held !== -1 && node.held !== c) {
            cost += SWITCH_COST;
          }
          var key = (p * 3 + held + 1) * (target + 1) + need;
          var known = into.get(key);
          if (!known || cost < known.cost) {
            into.set(key, { position: p, need: need, held: held, cost: cost, choice: c, after: node });
          }
        }
      }
    }
    for (k = kills; k >= 1; k--) {
      var earlier = new Map();
      nodes.forEach(function (node) {
        stepBack(node, layers[k - 1], minCalls * (k - 1), earlier);
      });
      nodes = earlier;
    }
    var route = null;
    nodes.forEach(function (node) {
      if (!route || node.cost < route.cost) {
        route = node;
      }
    });

    result.found = true;
    result.kills = kills;
    result.searchedKills = kills;
    result.switches = Math.floor(route.cost / SWITCH_COST);
    for (var n = route; n.after; n = n.after) {
      var used = choices[n.choice];
      var amount = used.amount[n.position];
      var index = result.plan.length + 1;
      result.total += amount;
      if (amount > 0) {
        result.relativeHitKills.push(index);
        result.hitKills.push(past.pastKills + index);
      }
      result.plan.push(Object.assign({
        index: index,
        kill: past.pastKills + index,
        mode: used.mode,
        looting: used.looting,
        calls: n.after.position - n.position,
        startCall: n.position,
        endCall: n.after.position,
        amount: amount,
        total: result.total
      }, roll(used, n.position)));
      result.callsUsed = n.after.position;
    }
    result.endOffset = past.advanceCalls + result.callsUsed;
    return result;
  }

  //when do i get N pearls
  function searchPearls(options) {
    var opts = options || {};
    var seed = opts.state ? null : resolveSeed(opts.seed);
    var looting = parseInteger(opts.looting, 'Looting', 0, MAX_LOOTING);
    var past = parsePastKills(opts);
    var target = parseInteger(opts.target, 'Pearls to reach', 1, MAX_SAFE);
    var maxKills = parseInteger(
      opts.maxKills == null ? DEFAULT_MAX_KILLS : opts.maxKills,
      'Kill limit',
      1,
      MAX_SAFE
    );
    if (past.pastKills > MAX_SAFE - maxKills) {
      throw new RangeError('Past kills plus the kill limit is too large to number exactly.');
    }
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

    var rng = opts.state ? createStateRng(opts.state) : createRng(seed);
    advanceRng(rng, past.advanceCalls, onProgress);
    if (onProgress) {
      onProgress({ phase: 'search', done: 0, total: maxKills });
    }

    var step = progressStep(maxKills);
    var nextReport = step;
    var total = 0;
    for (var k = 1; k <= maxKills; k++) {
      var pearls = nextKill(rng, looting);
      total += pearls;
      if (total >= target) {
        return {
          found: true,
          target: target,
          kill: past.pastKills + k,
          pearls: pearls,
          total: total,
          searched: k,
          maxKills: maxKills,
          looting: looting,
          pastWithoutLooting: past.pastWithoutLooting,
          pastWithLooting: past.pastWithLooting,
          pastKills: past.pastKills,
          advanceCalls: past.advanceCalls
        };
      }
      if (onProgress && k === nextReport) {
        onProgress({ phase: 'search', done: k, total: maxKills });
        nextReport += step;
      }
    }
    return {
      found: false,
      target: target,
      kill: null,
      pearls: 0,
      total: total,
      searched: maxKills,
      maxKills: maxKills,
      looting: looting,
      pastWithoutLooting: past.pastWithoutLooting,
      pastWithLooting: past.pastWithLooting,
      pastKills: past.pastKills,
      advanceCalls: past.advanceCalls
    };
  }

  //next dry streak
  function searchDryRun(options) {
    var opts = options || {};
    var seed = opts.state ? null : resolveSeed(opts.seed);
    var looting = parseInteger(opts.looting, 'Looting', 0, MAX_LOOTING);
    var past = parsePastKills(opts);
    var target = parseInteger(opts.target, 'Run length', 1, MAX_SAFE);
    var maxKills = parseInteger(
      opts.maxKills == null ? DEFAULT_MAX_KILLS : opts.maxKills,
      'Kill limit',
      1,
      MAX_SAFE
    );
    if (past.pastKills > MAX_SAFE - maxKills) {
      throw new RangeError('Past kills plus the kill limit is too large to number exactly.');
    }
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

    var rng = opts.state ? createStateRng(opts.state) : createRng(seed);
    advanceRng(rng, past.advanceCalls, onProgress);
    if (onProgress) {
      onProgress({ phase: 'search', done: 0, total: maxKills });
    }

    var step = progressStep(maxKills);
    var nextReport = step;
    var run = 0;
    var longestRun = 0;
    for (var k = 1; k <= maxKills; k++) {
      var pearls = nextKill(rng, looting);
      if (pearls === 0) {
        run += 1;
        if (run > longestRun) {
          longestRun = run;
        }
        if (run === target) {
          return {
            found: true,
            target: target,
            startKill: past.pastKills + k - run + 1,
            endKill: past.pastKills + k,
            longestRun: longestRun,
            searched: k,
            maxKills: maxKills,
            looting: looting,
            pastWithoutLooting: past.pastWithoutLooting,
            pastWithLooting: past.pastWithLooting,
            pastKills: past.pastKills,
            advanceCalls: past.advanceCalls
          };
        }
      } else {
        run = 0;
      }
      if (onProgress && k === nextReport) {
        onProgress({ phase: 'search', done: k, total: maxKills });
        nextReport += step;
      }
    }
    return {
      found: false,
      target: target,
      startKill: null,
      endKill: null,
      longestRun: longestRun,
      searched: maxKills,
      maxKills: maxKills,
      looting: looting,
      pastWithoutLooting: past.pastWithoutLooting,
      pastWithLooting: past.pastWithLooting,
      pastKills: past.pastKills,
      advanceCalls: past.advanceCalls
    };
  }

  //find where you are in the list from the drops you saw
  //kills = [{looting, pearls}], rods for blaze, coal bone skull for wither
  function findPosition(options) {
    var opts = options || {};
    var seed = opts.state ? null : resolveSeed(opts.seed);
    var version = resolveVersion(opts.version);
    var mob = resolveMob(opts.mob);
    var wither = mob === 'wither';
    var maxStart = parseInteger(
      opts.maxStart == null ? DEFAULT_FIND_LIMIT : opts.maxStart,
      'Roll limit',
      0,
      MAX_FIND_LIMIT
    );
    if (!Array.isArray(opts.kills) || opts.kills.length < 1 || opts.kills.length > MAX_FIND_KILLS) {
      throw new RangeError('Enter from 1 to ' + MAX_FIND_KILLS + ' kills.');
    }
    var fields = wither ? ['coal', 'bone', 'skull'] : [DROP_KEYS[mob]];
    var kills = opts.kills.map(function (kill) {
      var out = { looting: parseInteger(kill.looting, 'Looting', 0, MAX_LOOTING) };
      fields.forEach(function (field) {
        out[field] = parseInteger(kill[field], 'Drops', 0, 64);
      });
      return out;
    });
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

    function createSource() {
      if (opts.state) {
        return createStateRng(opts.state);
      }
      return createMobRng(mob, seed, version);
    }

    var tape = createTape(createSource(), maxStart + 1 + kills.length * 5 + 64);

    var matches = [];
    var matchCount = 0;
    var total = maxStart + 1;
    var step = progressStep(total);
    var nextReport = step;
    for (var start = 0; start <= maxStart; start++) {
      tape.seek(start);
      var matched = true;
      for (var k = 0; k < kills.length && matched; k++) {
        var kill = kills[k];
        if (wither) {
          var drop = nextWitherKill(tape, kill.looting, version);
          matched = drop.coal === kill.coal && drop.bone === kill.bone && drop.skull === kill.skull;
        } else {
          matched = nextKill(tape, kill.looting) === kill[DROP_KEYS[mob]];
        }
      }
      if (matched) {
        matchCount += 1;
        if (matches.length < MAX_FIND_MATCHES) {
          matches.push({ start: start, end: tape.position() });
        }
      }
      if (onProgress && start + 1 === nextReport) {
        onProgress({ phase: 'search', done: start + 1, total: total });
        nextReport += step;
      }
    }

    //1 match left, the state after the last kill lets the predictor and planner pick up from there
    var endState = null;
    if (matchCount === 1) {
      var rng = createSource();
      advanceRng(rng, matches[0].end, null);
      endState = rng.getState();
    }
    return {
      matches: matches,
      matchCount: matchCount,
      kills: kills.length,
      maxStart: maxStart,
      endState: endState
    };
  }

  return {
    SEQ_ID: ENDERMAN_SEQ_ID,
    WITHER_SEQ_ID: WITHER_SEQ_ID,
    BLAZE_SEQ_ID: BLAZE_SEQ_ID,
    VERSIONS: VERSIONS.slice(),
    DEFAULT_VERSION: DEFAULT_VERSION,
    DEFAULT_MAX_KILLS: DEFAULT_MAX_KILLS,
    DEFAULT_PLANNER_MAX_KILLS: DEFAULT_PLANNER_MAX_KILLS,
    DEFAULT_FIND_LIMIT: DEFAULT_FIND_LIMIT,
    MAX_FIND_LIMIT: MAX_FIND_LIMIT,
    MAX_FIND_KILLS: MAX_FIND_KILLS,
    MAX_TABLE_ROWS: MAX_TABLE_ROWS,
    MAX_LOOTING: MAX_LOOTING,
    MIN_SEED: MIN_SEED,
    MAX_SEED: MAX_SEED,
    parseSeed: parseSeed,
    parseInteger: parseInteger,
    createRng: createRng,
    createWitherRng: createWitherRng,
    createBlazeRng: createBlazeRng,
    createStateRng: createStateRng,
    parseRandomSequences: parseRandomSequences,
    nextKill: nextKill,
    nextWitherKill: nextWitherKill,
    nextWitherNonPlayerDeath: nextWitherNonPlayerDeath,
    witherKillCalls: witherKillCalls,
    witherSkullChance: witherSkullChance,
    buildTable: buildTable,
    buildWitherTable: buildWitherTable,
    planRoute: planRoute,
    searchPearls: searchPearls,
    searchDryRun: searchDryRun,
    findPosition: findPosition
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = EndermanEngine;
}
