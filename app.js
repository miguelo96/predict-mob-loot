(function () {
  'use strict';

  var engine = EndermanEngine();
  var MAX_SAFE = 9007199254740991;

  function $(id) {
    return document.getElementById(id);
  }

  /*
   * Runs one engine job for either the Web Worker or the inline fallback.
   * This function is stringified into the worker, so it must only reference
   * its own arguments (engine, message, onProgress).
   */
  function runEngineJob(engine, message, onProgress) {
    if (message.type === 'table') {
      return engine.buildTable({
        mob: message.mob,
        seed: message.seed,
        state: message.state,
        looting: message.looting,
        pastWithoutLooting: message.pastWithoutLooting,
        pastWithLooting: message.pastWithLooting,
        count: message.count,
        target: message.target,
        onProgress: onProgress
      });
    }
    if (message.type === 'witherTable') {
      return engine.buildWitherTable({
        seed: message.seed,
        state: message.state,
        looting: message.looting,
        pastWithoutLooting: message.pastWithoutLooting,
        pastWithLooting: message.pastWithLooting,
        pastNonPlayer: message.pastNonPlayer,
        count: message.count,
        target: message.target,
        onProgress: onProgress
      });
    }
    if (message.type === 'find') {
      return engine.findPosition({
        mob: message.mob,
        seed: message.seed,
        state: message.state,
        kills: message.kills,
        maxStart: message.maxStart,
        onProgress: onProgress
      });
    }
    if (message.type === 'plan') {
      return engine.planRoute({
        mob: message.mob,
        allowNonPlayer: message.allowNonPlayer,
        seed: message.seed,
        state: message.state,
        pastWithoutLooting: message.pastWithoutLooting,
        pastWithLooting: message.pastWithLooting,
        pastNonPlayer: message.pastNonPlayer,
        target: message.target,
        maxKills: message.maxKills,
        onProgress: onProgress
      });
    }
    throw new Error('Unknown job type: ' + message.type);
  }

  /*
   * This function is stringified together with EndermanEngine and runEngineJob
   * into a Blob and run as a Web Worker, so it must not reference anything
   * outside its own parameters (self, engine, runJob).
   */
  function searchWorkerMain(self, engine, runJob) {
    'use strict';

    self.onmessage = function (event) {
      var msg = event.data || {};

      function onProgress(info) {
        self.postMessage({
          id: msg.id,
          type: 'progress',
          phase: info.phase,
          done: info.done,
          total: info.total
        });
      }

      try {
        var result = runJob(engine, msg, onProgress);
        self.postMessage({ id: msg.id, type: 'done', result: result });
      } catch (err) {
        self.postMessage({
          id: msg.id,
          type: 'error',
          message: err && err.message ? err.message : String(err)
        });
      }
    };
  }

  var workerUrl = null;

  function getWorkerUrl() {
    if (!workerUrl) {
      var source =
        '"use strict";\n' +
        'var engine = (' + EndermanEngine.toString() + ')();\n' +
        'var runJob = (' + runEngineJob.toString() + ');\n' +
        '(' + searchWorkerMain.toString() + ')(self, engine, runJob);\n';
      workerUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    }
    return workerUrl;
  }

  function createWorkerJob(message, handlers) {
    var worker = null;
    try {
      worker = new Worker(getWorkerUrl());
    } catch (err) {
      // fallback for browsers that refuse Blob workers: run inline after a short yield so the "Searching..." state can paint. Cancel still works before the job starts.
      var cancelled = false;
      var timer = setTimeout(function () {
        if (cancelled) {
          return;
        }
        try {
          var result = runEngineJob(engine, message, handlers.onProgress);
          if (!cancelled) {
            handlers.onDone(result);
          }
        } catch (inlineErr) {
          if (!cancelled) {
            handlers.onError(inlineErr);
          }
        }
      }, 20);
      return {
        terminate: function () {
          cancelled = true;
          clearTimeout(timer);
        }
      };
    }

    worker.onmessage = function (event) {
      var data = event.data || {};
      if (data.id !== message.id) {
        return;
      }
      if (data.type === 'progress') {
        if (handlers.onProgress) {
          handlers.onProgress(data);
        }
      } else if (data.type === 'done') {
        worker.terminate();
        handlers.onDone(data.result);
      } else if (data.type === 'error') {
        worker.terminate();
        handlers.onError(new Error(data.message || 'The background worker reported an error.'));
      }
    };

    worker.onerror = function (event) {
      worker.terminate();
      var text = event && event.message ? event.message : 'The background worker failed to start.';
      handlers.onError(new Error(text));
    };

    worker.postMessage(message);

    return {
      terminate: function () {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      }
    };
  }

  function formatNumber(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function plural(n, singular, pluralForm) {
    return n === 1 ? singular : pluralForm || singular + 's';
  }

  function rangeText(first, last) {
    if (first === last) {
      return 'Kill ' + formatNumber(first);
    }
    return 'Kills ' + formatNumber(first) + ' to ' + formatNumber(last);
  }

  //for the summary above a table.
  function targetText(result, name) {
    var goal = formatNumber(result.target) + ' ' + plural(result.target, name);
    return result.targetKill === null
      ? ' ' + goal + ' would take over ' + formatNumber(engine.DEFAULT_MAX_KILLS) + ' kills.'
      : ' ' + goal + ' on kill ' + formatNumber(result.targetKill) + '.';
  }

  function clearFieldError(errorEl, inputEl) {
    errorEl.hidden = true;
    errorEl.textContent = '';
    if (inputEl) {
      inputEl.removeAttribute('aria-invalid');
    }
  }

  function showFieldError(errorEl, inputEl, message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
    if (inputEl) {
      inputEl.setAttribute('aria-invalid', 'true');
    }
  }

  var MOBS = ['enderman', 'blaze', 'wither'];

  function activateTab(which) {
    MOBS.forEach(function (mob) {
      var tab = $('tab-' + mob);
      tab.setAttribute('aria-selected', String(mob === which));
      tab.tabIndex = mob === which ? 0 : -1;
      $('panel-' + mob).hidden = mob !== which;
    });
  }

  MOBS.forEach(function (mob, i) {
    $('tab-' + mob).addEventListener('click', function () {
      activateTab(mob);
    });
    $('tab-' + mob).addEventListener('keydown', function (event) {
      var move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (move) {
        event.preventDefault();
        var next = MOBS[(i + move + MOBS.length) % MOBS.length];
        activateTab(next);
        $('tab-' + next).focus();
      }
    });
  });

  var ENDERMAN_ID = engine.SEQ_ID;
  var WITHER_ID = engine.WITHER_SEQ_ID;
  var BLAZE_ID = engine.BLAZE_SEQ_ID;
  var nextJobId = 1;
  var worldFileInput = $('world-file');
  var worldClearButton = $('world-clear');
  var worldStatus = $('world-status');
  var worldError = $('world-error');
  var savedWorld = null;
  var worldLoadId = 0;

  var foundPositions = {}; // sequence id -> { state, calls }, set by the finders
  var finders = [];
  var planners = {}; // sequence id -> planner

  //route only valid for the position it was planned from.
  function invalidatePlanner(id) {
    if (planners[id]) {
      planners[id].invalidate();
    }
  }

  function fileState(id) {
    return savedWorld ? savedWorld.sequences.get(id) : undefined;
  }

  // the [s0, s1] state to continue from for one mob: a position found from drops, then the saved world, or undefined to use the seed.
  function savedState(id) {
    return foundPositions[id] ? foundPositions[id].state : fileState(id);
  }

  function originText(id) {
    if (foundPositions[id]) {
      return 'Starting from the position you found.';
    }
    return fileState(id) ? 'Starting from the world file.' : '';
  }

  function readWorldFile(file) {
    return file.arrayBuffer().then(function (buffer) {
      var bytes = new Uint8Array(buffer);
      if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
        return bytes;
      }
      if (typeof DecompressionStream !== 'function') {
        throw new Error('This browser cannot unpack the file. Use a newer browser version.');
      }
      var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      return new Response(stream).arrayBuffer().then(
        function (unpacked) {
          return new Uint8Array(unpacked);
        },
        function () {
          throw new Error('The file is damaged and could not be unpacked.');
        }
      );
    }).then(engine.parseRandomSequences);
  }

  function describeWorld() {
    var missing = [[ENDERMAN_ID, 'enderman'], [BLAZE_ID, 'blaze'], [WITHER_ID, 'wither skeleton']]
      .filter(function (mob) { return !fileState(mob[0]); })
      .map(function (mob) { return mob[1]; });
    return missing.length === 0
      ? 'World file loaded.'
      : 'World file loaded. No ' + missing.join(' or ') + ' has died there yet, so use the seed with 0 past kills.';
  }

  function setSavedWorld(world) {
    savedWorld = world;
    var wither = Boolean(fileState(WITHER_ID));
    simpleMobs.forEach(function (mob) {
      mob.seedInput.disabled = Boolean(fileState(mob.id));
    });
    witherSeedInput.disabled = wither;
    worldClearButton.hidden = !world;
    worldStatus.textContent = world ? describeWorld() : '';
  }

  // past kills mean something different with and without a file, so a stale count must not carry over.
  function changeSavedWorld(world) {
    finders.forEach(function (finder) {
      finder.invalidate();
    });
    setSavedWorld(world);
    simpleMobs.forEach(function (mob) {
      mob.pastInputs.forEach(function (input) {
        input.value = '0';
      });
      mob.handleBaseChange();
    });
    [witherPastWithoutInput, witherPastWithInput, witherPastNonPlayerInput].forEach(function (input) {
      input.value = '0';
    });
    handleWitherBaseChange();
  }

  worldFileInput.addEventListener('change', function () {
    var file = worldFileInput.files[0];
    if (!file) {
      return;
    }
    var loadId = ++worldLoadId;
    clearFieldError(worldError, worldFileInput);
    readWorldFile(file).then(
      function (world) {
        if (loadId === worldLoadId) {
          changeSavedWorld(world);
        }
      },
      function (err) {
        if (loadId === worldLoadId) {
          changeSavedWorld(null);
          showFieldError(worldError, worldFileInput, err.message);
        }
      }
    );
  });
  worldClearButton.addEventListener('click', function () {
    worldLoadId += 1;
    worldFileInput.value = '';
    clearFieldError(worldError, worldFileInput);
    changeSavedWorld(null);
  });


  function showTool(mob, tool) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-tools="' + mob + '"] button'), function (button) {
      var active = button.dataset.tool === tool;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      $(mob + '-pane-' + button.dataset.tool).hidden = !active;
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-tools]'), function (list) {
    var buttons = Array.prototype.slice.call(list.querySelectorAll('button'));
    buttons.forEach(function (button, i) {
      button.addEventListener('click', function () {
        showTool(list.dataset.tools, button.dataset.tool);
      });
      button.addEventListener('keydown', function (event) {
        var move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (move) {
          event.preventDefault();
          var next = buttons[(i + move + buttons.length) % buttons.length];
          next.click();
          next.focus();
        }
      });
    });
    showTool(list.dataset.tools, 'drops');
  });

  //endermem and blaze

  // cfg: { id, mob, prefix, key, item, targetLabel }
  function createSimpleMob(cfg) {
    var seedInput = $(cfg.prefix + 'seed');
    var lootingSelect = $(cfg.prefix + 'looting');
    var pastWithoutInput = $(cfg.prefix + 'past-without-looting');
    var pastWithInput = $(cfg.prefix + 'past-with-looting');
    var killsToShowInput = $(cfg.prefix + 'kills-to-show');
    var inputsForm = $(cfg.prefix + 'inputs-form');
    var inputsError = $(cfg.prefix + 'inputs-error');

    var tableStatus = $(cfg.prefix + 'table-status');
    var tableSummary = $(cfg.prefix + 'table-summary');
    var tableWrap = $(cfg.prefix + 'table-wrap');
    var tableBody = $(cfg.prefix + 'table-body');
    var tableEmpty = $(cfg.prefix + 'table-empty');

    var targetInput = $(cfg.prefix + 'target');
    var baseFields = [targetInput, seedInput, lootingSelect, pastWithoutInput, pastWithInput, killsToShowInput];

    function clearInputError() {
      inputsError.hidden = true;
      inputsError.textContent = '';
      for (var i = 0; i < baseFields.length; i++) {
        baseFields[i].removeAttribute('aria-invalid');
      }
    }

    function showInputError(message, field) {
      inputsError.textContent = message;
      inputsError.hidden = false;
      for (var i = 0; i < baseFields.length; i++) {
        baseFields[i].removeAttribute('aria-invalid');
      }
      if (field) {
        field.setAttribute('aria-invalid', 'true');
      }
    }

    function readBaseInputs() {
      var looting;
      var state = savedState(cfg.id);
      try {
        if (!state) {
          engine.parseSeed(seedInput.value);
        }
      } catch (err) {
        return { ok: false, field: seedInput, message: err.message };
      }
      try {
        looting = engine.parseInteger(lootingSelect.value, 'Looting', 0, engine.MAX_LOOTING);
      } catch (err) {
        return { ok: false, field: lootingSelect, message: err.message };
      }
      var pastWithoutLooting;
      try {
        pastWithoutLooting = engine.parseInteger(
          pastWithoutInput.value,
          'Past no Looting kills',
          0,
          MAX_SAFE
        );
      } catch (err) {
        return { ok: false, field: pastWithoutInput, message: err.message };
      }
      var pastWithLooting;
      try {
        pastWithLooting = engine.parseInteger(
          pastWithInput.value,
          'Past Looting kills',
          0,
          MAX_SAFE
        );
      } catch (err) {
        return { ok: false, field: pastWithInput, message: err.message };
      }
      if (pastWithoutLooting > MAX_SAFE - pastWithLooting) {
        return {
          ok: false,
          field: pastWithInput,
          message: 'Past kills total is too large to number exactly.'
        };
      }
      var pastKills = pastWithoutLooting + pastWithLooting;
      var advanceCalls = BigInt(pastWithoutLooting) + 2n * BigInt(pastWithLooting);
      if (advanceCalls > BigInt(MAX_SAFE)) {
        return {
          ok: false,
          field: pastWithInput,
          message: 'Past kills would advance the RNG too far to compute exactly.'
        };
      }
      var count;
      try {
        count = engine.parseInteger(killsToShowInput.value, 'Kills to show', 1, engine.MAX_TABLE_ROWS);
      } catch (err) {
        return { ok: false, field: killsToShowInput, message: err.message };
      }
      if (pastKills > MAX_SAFE - count) {
        return {
          ok: false,
          field: killsToShowInput,
          message: 'Past kills plus kills to show is too large to number exactly.'
        };
      }
      var target;
      try {
        target = engine.parseInteger(targetInput.value, cfg.targetLabel, 1, MAX_SAFE);
      } catch (err) {
        return { ok: false, field: targetInput, message: err.message };
      }
      return {
        ok: true,
        target: target,
        seed: seedInput.value.trim(),
        state: state,
        looting: looting,
        pastWithoutLooting: pastWithoutLooting,
        pastWithLooting: pastWithLooting,
        pastKills: pastKills,
        advanceCalls: Number(advanceCalls),
        count: count
      };
    }

    var tableJob = null;
    var tableTimer = null;
    var staleTimer = null;

    function cancelTableJob() {
      if (tableJob) {
        var job = tableJob;
        tableJob = null;
        job.handle.terminate();
      }
    }

    function setTableEmpty(message) {
      tableWrap.hidden = true;
      tableEmpty.hidden = false;
      tableEmpty.textContent = message;
      tableSummary.textContent = '';
      tableBody.textContent = '';
    }

    function renderTable(result) {
      var fragment = document.createDocumentFragment();
      for (var i = 0; i < result.rows.length; i++) {
        var row = result.rows[i];
        var tr = document.createElement('tr');

        var killCell = document.createElement('th');
        killCell.scope = 'row';
        killCell.textContent = formatNumber(row.kill);

        var dropCell = document.createElement('td');
        dropCell.className = 'num';
        dropCell.textContent = formatNumber(row[cfg.key]);

        var totalCell = document.createElement('td');
        totalCell.className = 'num';
        totalCell.textContent = formatNumber(row.total);

        tr.appendChild(killCell);
        tr.appendChild(dropCell);
        tr.appendChild(totalCell);
        fragment.appendChild(tr);
      }

      tableBody.textContent = '';
      tableBody.appendChild(fragment);
      tableWrap.hidden = false;
      tableEmpty.hidden = true;
      tableSummary.textContent =
        rangeText(result.firstKill, result.lastKill) + ': ' + formatNumber(result.total) + ' ' +
        plural(result.total, cfg.item) + '.' + targetText(result, cfg.item);
    }

    function updateTable() {
      cancelTableJob();
      clearTimeout(staleTimer);
      if (!savedState(cfg.id) && seedInput.value.trim() === '') {
        clearInputError();
        setTableEmpty('Enter a seed or load a world file.');
        tableStatus.textContent = '';
        return;
      }
      var base = readBaseInputs();
      if (!base.ok) {
        showInputError(base.message, base.field);
        setTableEmpty('');
        tableStatus.textContent = '';
        return;
      }
      clearInputError();

      var id = nextJobId++;
      var message = {
        id: id,
        type: 'table',
        mob: cfg.mob,
        seed: base.seed,
        state: base.state,
        looting: base.looting,
        pastWithoutLooting: base.pastWithoutLooting,
        pastWithLooting: base.pastWithLooting,
        count: base.count,
        target: base.target
      };

      var job = { id: id, handle: null };
      tableJob = job;
      tableStatus.textContent = 'calculating...';
      // slow ones show calculating so old rows dont sit there
      staleTimer = setTimeout(function () {
        if (tableJob === job) {
          setTableEmpty('calculating...');
        }
      }, 250);
      if (tableWrap.hidden) {
        tableEmpty.hidden = false;
        tableEmpty.textContent = 'calculating...';
      }

      job.handle = createWorkerJob(message, {
        onProgress: function (p) {
          if (tableJob !== job) {
            return;
          }
          if (p.phase === 'advance') {
            tableStatus.textContent =
              'Skipping past kills: ' + Math.floor((p.done / p.total) * 100) + '%';
          }
        },
        onDone: function (result) {
          if (tableJob !== job) {
            return;
          }
          tableJob = null;
          tableStatus.textContent = '';
          renderTable(result);
        },
        onError: function (err) {
          if (tableJob !== job) {
            return;
          }
          tableJob = null;
          tableStatus.textContent = '';
          showInputError(err.message, null);
          setTableEmpty('');
        }
      });
    }

    function scheduleTableUpdate(delay) {
      if (tableTimer !== null) {
        clearTimeout(tableTimer);
      }
      tableTimer = setTimeout(function () {
        tableTimer = null;
        updateTable();
      }, delay == null ? 120 : delay);
    }

    function handleBaseChange() {
      $(cfg.prefix + 'origin').textContent = originText(cfg.id);
      invalidatePlanner(cfg.id);
      scheduleTableUpdate(120);
    }

    seedInput.addEventListener('input', handleBaseChange);
    lootingSelect.addEventListener('change', handleBaseChange);
    pastWithoutInput.addEventListener('input', handleBaseChange);
    pastWithInput.addEventListener('input', handleBaseChange);
    targetInput.addEventListener('input', handleBaseChange);
    killsToShowInput.addEventListener('input', function () {
      scheduleTableUpdate(120);
    });

    inputsForm.addEventListener('submit', function (event) {
      event.preventDefault();
      scheduleTableUpdate(0);
    });

    return {
      id: cfg.id,
      seedInput: seedInput,
      pastInputs: [pastWithoutInput, pastWithInput],
      handleBaseChange: handleBaseChange,
      updateTable: updateTable,
      cancelTableJob: cancelTableJob,
      readBase: readBaseInputs,
      showBaseError: showInputError,
      clearBaseError: clearInputError
    };
  }

  var enderman = createSimpleMob({
    id: ENDERMAN_ID, mob: 'enderman', prefix: '', key: 'pearls', item: 'pearl', targetLabel: 'Pearls wanted'
  });
  var blaze = createSimpleMob({
    id: BLAZE_ID, mob: 'blaze', prefix: 'blaze-', key: 'rods', item: 'rod', targetLabel: 'Rods wanted'
  });
  var simpleMobs = [enderman, blaze];

  var witherSeedInput = $('wither-seed');
  var witherLootingSelect = $('wither-looting');
  var witherKillsToShowInput = $('wither-kills-to-show');
  var witherPastWithoutInput = $('wither-past-without-looting');
  var witherPastWithInput = $('wither-past-with-looting');
  var witherPastNonPlayerInput = $('wither-past-non-player');
  var witherInputsForm = $('wither-inputs-form');
  var witherInputsError = $('wither-inputs-error');

  var witherTableStatus = $('wither-table-status');
  var witherTableSummary = $('wither-table-summary');
  var witherTableWrap = $('wither-table-wrap');
  var witherTableBody = $('wither-table-body');
  var witherTableEmpty = $('wither-table-empty');

  var witherTargetInput = $('wither-target');
  var witherBaseFields = [
    witherTargetInput,
    witherSeedInput,
    witherLootingSelect,
    witherKillsToShowInput,
    witherPastWithoutInput,
    witherPastWithInput,
    witherPastNonPlayerInput
  ];

  var witherTableJob = null;
  var witherTableTimer = null;
  var witherStaleTimer = null;

  function clearWitherInputError() {
    witherInputsError.hidden = true;
    witherInputsError.textContent = '';
    for (var i = 0; i < witherBaseFields.length; i++) {
      witherBaseFields[i].removeAttribute('aria-invalid');
    }
  }

  function showWitherInputError(message, field) {
    witherInputsError.textContent = message;
    witherInputsError.hidden = false;
    for (var i = 0; i < witherBaseFields.length; i++) {
      witherBaseFields[i].removeAttribute('aria-invalid');
    }
    if (field) {
      field.setAttribute('aria-invalid', 'true');
    }
  }

  //reads the wither seed and past kills (used by both the predictor and the planner). when needPrediction is true, also validates looting and kills-to-show for the prediction table.

  function readWitherBase(needPrediction) {
    var state = savedState(WITHER_ID);
    try {
      if (!state) {
        engine.parseSeed(witherSeedInput.value);
      }
    } catch (err) {
      return { ok: false, field: witherSeedInput, message: err.message };
    }
    var pastWithoutLooting;
    try {
      pastWithoutLooting = engine.parseInteger(
        witherPastWithoutInput.value,
        'Past no Looting kills',
        0,
        MAX_SAFE
      );
    } catch (err) {
      return { ok: false, field: witherPastWithoutInput, message: err.message };
    }
    var pastWithLooting;
    try {
      pastWithLooting = engine.parseInteger(
        witherPastWithInput.value,
        'Past Looting kills',
        0,
        MAX_SAFE
      );
    } catch (err) {
      return { ok: false, field: witherPastWithInput, message: err.message };
    }
    var pastNonPlayer;
    try {
      pastNonPlayer = engine.parseInteger(
        witherPastNonPlayerInput.value,
        'Past other deaths',
        0,
        MAX_SAFE
      );
    } catch (err) {
      return { ok: false, field: witherPastNonPlayerInput, message: err.message };
    }
    var pastBig = BigInt(pastWithoutLooting) + BigInt(pastWithLooting) + BigInt(pastNonPlayer);
    if (pastBig > BigInt(MAX_SAFE)) {
      return {
        ok: false,
        field: witherPastWithInput,
        message: 'Past kills total is too large to number exactly.'
      };
    }
    var pastKills = Number(pastBig);
    var advanceBig =
      3n * BigInt(pastWithoutLooting) + 5n * BigInt(pastWithLooting) + 2n * BigInt(pastNonPlayer);
    if (advanceBig > BigInt(MAX_SAFE)) {
      return {
        ok: false,
        field: witherPastWithInput,
        message: 'Past kills would advance the RNG too far to compute exactly.'
      };
    }
    var target;
    try {
      target = engine.parseInteger(witherTargetInput.value, 'Skulls wanted', 1, MAX_SAFE);
    } catch (err) {
      return { ok: false, field: witherTargetInput, message: err.message };
    }
    var base = {
      ok: true,
      target: target,
      seed: witherSeedInput.value.trim(),
      state: state,
      pastWithoutLooting: pastWithoutLooting,
      pastWithLooting: pastWithLooting,
      pastNonPlayer: pastNonPlayer,
      pastKills: pastKills,
      advanceCalls: Number(advanceBig)
    };
    if (!needPrediction) {
      return base;
    }

    try {
      base.looting = engine.parseInteger(
        witherLootingSelect.value,
        'Looting',
        0,
        engine.MAX_LOOTING
      );
    } catch (err) {
      return { ok: false, field: witherLootingSelect, message: err.message };
    }
    try {
      base.count = engine.parseInteger(
        witherKillsToShowInput.value,
        'Kills to show',
        1,
        engine.MAX_TABLE_ROWS
      );
    } catch (err) {
      return { ok: false, field: witherKillsToShowInput, message: err.message };
    }
    if (pastKills > MAX_SAFE - base.count) {
      return {
        ok: false,
        field: witherKillsToShowInput,
        message: 'Past kills plus kills to show is too large to number exactly.'
      };
    }
    return base;
  }

  function cancelWitherTableJob() {
    if (witherTableJob) {
      var job = witherTableJob;
      witherTableJob = null;
      job.handle.terminate();
    }
  }

  function setWitherTableEmpty(message) {
    witherTableWrap.hidden = true;
    witherTableEmpty.hidden = false;
    witherTableEmpty.textContent = message;
    witherTableSummary.textContent = '';
    witherTableBody.textContent = '';
  }

  function renderWitherTable(result) {
    var fragment = document.createDocumentFragment();
    for (var i = 0; i < result.rows.length; i++) {
      var row = result.rows[i];
      var tr = document.createElement('tr');

      var killCell = document.createElement('th');
      killCell.scope = 'row';
      killCell.textContent = formatNumber(row.kill);

      var coalCell = document.createElement('td');
      coalCell.className = 'num';
      coalCell.textContent = formatNumber(row.coal);

      var boneCell = document.createElement('td');
      boneCell.className = 'num';
      boneCell.textContent = formatNumber(row.bone);

      var skullCell = document.createElement('td');
      skullCell.className = row.skull ? 'num skull-hit' : 'num';
      skullCell.textContent = formatNumber(row.skull);

      var totalCell = document.createElement('td');
      totalCell.className = 'num';
      totalCell.textContent = formatNumber(row.skullTotal);

      tr.appendChild(killCell);
      tr.appendChild(coalCell);
      tr.appendChild(boneCell);
      tr.appendChild(skullCell);
      tr.appendChild(totalCell);
      fragment.appendChild(tr);
    }

    witherTableBody.textContent = '';
    witherTableBody.appendChild(fragment);
    witherTableWrap.hidden = false;
    witherTableEmpty.hidden = true;

    witherTableSummary.textContent =
      rangeText(result.firstKill, result.lastKill) + ': ' + formatNumber(result.skullTotal) + ' ' +
      plural(result.skullTotal, 'skull') + ', ' + formatNumber(result.coalTotal) + ' coal, ' +
      formatNumber(result.boneTotal) + ' ' + plural(result.boneTotal, 'bone') + '.' +
      targetText(result, 'skull');
  }

  function updateWitherTable() {
    cancelWitherTableJob();
    clearTimeout(witherStaleTimer);
    if (!savedState(WITHER_ID) && witherSeedInput.value.trim() === '') {
      clearWitherInputError();
      setWitherTableEmpty('Enter a seed or load a world file.');
      witherTableStatus.textContent = '';
      return;
    }
    var base = readWitherBase(true);
    if (!base.ok) {
      showWitherInputError(base.message, base.field);
      setWitherTableEmpty('');
      witherTableStatus.textContent = '';
      return;
    }
    clearWitherInputError();

    var id = nextJobId++;
    var message = {
      id: id,
      type: 'witherTable',
      seed: base.seed,
      state: base.state,
      looting: base.looting,
      pastWithoutLooting: base.pastWithoutLooting,
      pastWithLooting: base.pastWithLooting,
      pastNonPlayer: base.pastNonPlayer,
      count: base.count,
      target: base.target
    };

    var job = { id: id, handle: null };
    witherTableJob = job;
    witherTableStatus.textContent = 'Calculating…';
    witherStaleTimer = setTimeout(function () {
      if (witherTableJob === job) {
        setWitherTableEmpty('Calculating…');
      }
    }, 250);
    if (witherTableWrap.hidden) {
      witherTableEmpty.hidden = false;
      witherTableEmpty.textContent = 'Calculating…';
    }

    job.handle = createWorkerJob(message, {
      onProgress: function (p) {
        if (witherTableJob !== job) {
          return;
        }
        if (p.phase === 'advance') {
          witherTableStatus.textContent =
            'Skipping past kills: ' + Math.floor((p.done / p.total) * 100) + '%';
        }
      },
      onDone: function (result) {
        if (witherTableJob !== job) {
          return;
        }
        witherTableJob = null;
        witherTableStatus.textContent = '';
        renderWitherTable(result);
      },
      onError: function (err) {
        if (witherTableJob !== job) {
          return;
        }
        witherTableJob = null;
        witherTableStatus.textContent = '';
        showWitherInputError(err.message, null);
        setWitherTableEmpty('');
      }
    });
  }

  function scheduleWitherTableUpdate(delay) {
    if (witherTableTimer !== null) {
      clearTimeout(witherTableTimer);
    }
    witherTableTimer = setTimeout(function () {
      witherTableTimer = null;
      updateWitherTable();
    }, delay == null ? 120 : delay);
  }

  function handleWitherBaseChange() {
    $('wither-origin').textContent = originText(WITHER_ID);
    invalidatePlanner(WITHER_ID);
    scheduleWitherTableUpdate(120);
  }

  witherSeedInput.addEventListener('input', handleWitherBaseChange);
  witherPastWithoutInput.addEventListener('input', handleWitherBaseChange);
  witherPastWithInput.addEventListener('input', handleWitherBaseChange);
  witherPastNonPlayerInput.addEventListener('input', handleWitherBaseChange);
  witherTargetInput.addEventListener('input', handleWitherBaseChange);
  witherLootingSelect.addEventListener('change', function () {
    scheduleWitherTableUpdate(120);
  });
  witherKillsToShowInput.addEventListener('input', function () {
    scheduleWitherTableUpdate(120);
  });
  witherInputsForm.addEventListener('submit', function (event) {
    event.preventDefault();
    scheduleWitherTableUpdate(0);
  });

  // copy a template into the section with id `prefix`; returns its parts.
  function fillFromTemplate(templateId, prefix) {
    var root = $(prefix);
    root.appendChild(document.importNode($(templateId).content, true));
    var el = {};
    Array.prototype.forEach.call(root.querySelectorAll('[data-id]'), function (node) {
      node.id = prefix + '-' + node.dataset.id;
      el[node.dataset.id] = node;
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-for]'), function (node) {
      node.htmlFor = prefix + '-' + node.dataset.for;
    });
    return el;
  }

//for route

  var MODE_NAMES = { hand: 'No Looting', looting: 'Looting III', nonPlayer: 'Not by you' };

  // cfg: { id, mob, prefix, goal, readBase(), showBaseError(),
  //        clearBaseError(), columns: [[key, heading]] }
  function createPlanner(cfg) {
    var el = fillFromTemplate('planner-template', cfg.prefix);
    var job = null;
    el.option.hidden = cfg.mob !== 'wither';

    function addCell(tr, tag, text, className) {
      var cell = document.createElement(tag);
      cell.textContent = text;
      if (className) {
        cell.className = className;
      }
      tr.appendChild(cell);
      return cell;
    }
    var headings = [['Kill', ''], ['Weapon', '']].concat(
      cfg.columns.map(function (column) { return [column[1], 'num']; }),
      [['Total', 'num']]
    );
    headings.forEach(function (heading) {
      addCell(el.head, 'th', heading[0], heading[1]).scope = 'col';
    });

    function stopJob() {
      if (job) {
        job.handle.terminate();
        job = null;
      }
      el.progress.hidden = true;
      el.go.disabled = false;
    }

    function invalidate() {
      stopJob();
      clearFieldError(el.error, null);
      el.result.textContent = '';
      el.segments.textContent = '';
      el.rows.textContent = '';
      el.wrap.hidden = true;
      el.note.hidden = true;
    }

    function segmentText(plan) {
      var parts = [];
      var first = 0;
      for (var i = 1; i <= plan.length; i++) {
        if (i === plan.length || plan[i].mode !== plan[first].mode) {
          var from = formatNumber(plan[first].kill);
          var to = formatNumber(plan[i - 1].kill);
          parts.push(
            (parts.length ? MODE_NAMES[plan[first].mode].replace(/^N/, function (c) { return c.toLowerCase(); }) : MODE_NAMES[plan[first].mode]) +
            ' ' + (from === to ? from : from + '-' + to)
          );
          first = i;
        }
      }
      return parts.length > 20 ? '' : parts.join(', ') + '.';
    }

    function show(result) {
      var goalText = formatNumber(result.target) + ' ' + plural(result.target, cfg.goal);
      if (!result.found) {
        el.result.textContent =
          'No route to ' + goalText + ' within ' + formatNumber(result.maxKills) + ' ' +
          plural(result.maxKills, 'kill') + '.';
        return;
      }
      var others = result.plan.filter(function (step) {
        return step.mode === 'nonPlayer';
      }).length;
      el.result.textContent =
        goalText + ' in ' + formatNumber(result.kills) + ' ' +
        plural(result.kills, others ? 'death' : 'kill') + ', ' + formatNumber(result.switches) +
        ' weapon ' + plural(result.switches, 'switch', 'switches') +
        (others ? ', ' + formatNumber(others) + ' not by you' : '') +
        (result.total > result.target ? ' (gives ' + formatNumber(result.total) + ')' : '') + '.';
      el.segments.textContent = segmentText(result.plan) + ' ' +
        [['No Looting', result.handOnlyKills], ['Looting III', result.lootingOnlyKills]].map(function (only) {
          return only[0] + ' only: ' +
            (only[1] === null ? 'over ' + formatNumber(result.maxKills) : formatNumber(only[1]));
        }).join('. ') + '.';
      var fragment = document.createDocumentFragment();
      result.plan.forEach(function (step, i) {
        var tr = document.createElement('tr');
        if (i > 0 && result.plan[i - 1].mode !== step.mode) {
          tr.className = 'weapon-change';
        }
        addCell(tr, 'th', formatNumber(step.kill)).scope = 'row';
        addCell(tr, 'td', MODE_NAMES[step.mode]);
        cfg.columns.forEach(function (column) {
          addCell(tr, 'td', String(step[column[0]]),
            column[0] === 'skull' && step.skull ? 'num skull-hit' : 'num');
        });
        addCell(tr, 'td', formatNumber(step.total), 'num');
        fragment.appendChild(tr);
      });
      el.rows.appendChild(fragment);
      el.wrap.hidden = false;
      el.note.hidden = false;
    }

    function start() {
      invalidate();
      var base = cfg.readBase();
      if (!base.ok) {
        cfg.showBaseError(base.message, base.field);
        base.field.focus();
        return;
      }
      cfg.clearBaseError();
      var thisJob = { handle: null };
      job = thisJob;
      el.bar.max = 1;
      el.bar.value = 0;
      el.progress.hidden = false;
      el.go.disabled = true;
      thisJob.handle = createWorkerJob({
        id: nextJobId++,
        type: 'plan',
        mob: cfg.mob,
        allowNonPlayer: cfg.mob === 'wither' && el['non-player'].checked,
        seed: base.seed,
        state: base.state,
        pastWithoutLooting: base.pastWithoutLooting,
        pastWithLooting: base.pastWithLooting,
        pastNonPlayer: base.pastNonPlayer,
        target: base.target
      }, {
        onProgress: function (p) {
          if (job === thisJob) {
            el.bar.value = p.total > 0 ? p.done / p.total : 0;
          }
        },
        onDone: function (result) {
          if (job === thisJob) {
            stopJob();
            show(result);
          }
        },
        onError: function (err) {
          if (job === thisJob) {
            stopJob();
            showFieldError(el.error, null, err.message);
          }
        }
      });
    }

    el.form.addEventListener('submit', function (event) {
      event.preventDefault();
      start();
    });
    el['non-player'].addEventListener('change', invalidate);
    el.cancel.addEventListener('click', function () {
      stopJob();
      el.result.textContent = 'Planning cancelled.';
    });
    return { invalidate: invalidate, stopJob: stopJob };
  }

  planners[ENDERMAN_ID] = createPlanner({
    id: ENDERMAN_ID,
    mob: 'enderman',
    prefix: 'enderman-planner',
    goal: 'pearl',
    readBase: enderman.readBase,
    showBaseError: enderman.showBaseError,
    clearBaseError: enderman.clearBaseError,
    columns: [['pearls', 'Pearls']]
  });
  planners[BLAZE_ID] = createPlanner({
    id: BLAZE_ID,
    mob: 'blaze',
    prefix: 'blaze-planner',
    goal: 'rod',
    readBase: blaze.readBase,
    showBaseError: blaze.showBaseError,
    clearBaseError: blaze.clearBaseError,
    columns: [['rods', 'Rods']]
  });
  planners[WITHER_ID] = createPlanner({
    id: WITHER_ID,
    mob: 'wither',
    prefix: 'wither-planner',
    goal: 'skull',
    readBase: function () { return readWitherBase(false); },
    showBaseError: showWitherInputError,
    clearBaseError: clearWitherInputError,
    columns: [['coal', 'Coal'], ['bone', 'Bones'], ['skull', 'Skull']]
  });

  // cfg: { id, mob, prefix, seedInput, pastInputs, onPosition(),
  //        drops: [{ key, label, base, looting }], hint }
  function createFinder(cfg) {
    var el = fillFromTemplate('finder-template', cfg.prefix);
    el.limit.value = String(engine.DEFAULT_FIND_LIMIT);
    el.need.textContent = cfg.hint;

    var kills = [];
    var job = null;
    var match = null;

    function stopJob() {
      if (job) {
        job.handle.terminate();
        job = null;
      }
      el.progress.hidden = true;
      el.find.disabled = false;
    }

    //drop the last result, and stops using it if it was in use.
    function invalidate() {
      stopJob();
      match = null;
      delete foundPositions[cfg.id];
      clearFieldError(el.error, el.limit);
      el.result.textContent = '';
      el.use.hidden = true;
      el.stop.hidden = true;
      el['matches-wrap'].hidden = true;
      el.matches.textContent = '';
    }

    function refreshPredictions() {
      cfg.pastInputs.forEach(function (input) {
        input.value = '0';
      });
      cfg.onPosition();
    }

    function changeKills() {
      var wasUsed = Boolean(foundPositions[cfg.id]);
      invalidate();
      if (wasUsed) {
        refreshPredictions();
      }
      el.kills.textContent = '';
      kills.forEach(function (kill, i) {
        var item = document.createElement('li');
        item.textContent = (i + 1) + '. ' + (kill.looting ? 'L' + kill.looting : 'No Looting') + ': ' +
          cfg.drops.map(function (drop) {
            return kill[drop.key] + ' ' + drop.short;
          }).join(', ');
        el.kills.appendChild(item);
      });
      el.edit.hidden = kills.length === 0;
    }

    function addKill(values) {
      if (kills.length >= engine.MAX_FIND_KILLS) {
        return;
      }
      values.looting = Number(el.weapon.value);
      kills.push(values);
      changeKills();
    }

    //only offers drops the chosen weapon can give.
    function renderDrops() {
      var looting = Number(el.weapon.value);
      el.drops.textContent = '';
      if (cfg.drops.length === 1) {
        var only = cfg.drops[0];
        for (var n = 0; n <= only.base + only.looting * looting; n++) {
          (function (count) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'primary';
            button.textContent = String(count);
            button.setAttribute('aria-label', 'Add kill with ' + count + ' ' + plural(count, only.label));
            button.addEventListener('click', function () {
              var values = {};
              values[only.key] = count;
              addKill(values);
            });
            el.drops.appendChild(button);
          })(n);
        }
        return;
      }
      var selects = cfg.drops.map(function (drop) {
        var field = document.createElement('div');
        field.className = 'field';
        var label = document.createElement('label');
        var select = document.createElement('select');
        select.id = cfg.prefix + '-' + drop.key;
        label.htmlFor = select.id;
        label.textContent = drop.label;
        for (var v = 0; v <= drop.base + drop.looting * looting; v++) {
          select.appendChild(new Option(String(v), String(v)));
        }
        field.appendChild(label);
        field.appendChild(select);
        el.drops.appendChild(field);
        return select;
      });
      var add = document.createElement('button');
      add.type = 'button';
      add.id = cfg.prefix + '-add';
      add.className = 'primary';
      add.textContent = 'Add kill';
      add.addEventListener('click', function () {
        var values = {};
        cfg.drops.forEach(function (drop, i) {
          values[drop.key] = Number(selects[i].value);
          selects[i].value = '0';
        });
        addKill(values);
      });
      el.drops.appendChild(add);
    }

    function showResult(result) {
      var searched = 'the first ' + formatNumber(result.maxStart) + ' calls';
      if (result.matchCount === 0) {
        el.result.textContent =
          'No match in ' + searched + '. Check the seed and kills, or search more calls.';
        return;
      }
      if (result.matchCount === 1) {
        match = { state: result.endState, calls: result.matches[0].end };
        el.result.textContent =
          'Found: ' + formatNumber(match.calls) + ' calls in after your last kill.';
        el.use.hidden = false;
      } else {
        el.result.textContent =
          formatNumber(result.matchCount) + ' matches. Add more kills.' +
          (result.matches.length < result.matchCount
            ? ' Showing ' + formatNumber(result.matches.length) + '.'
            : '');
      }
      result.matches.forEach(function (item) {
        var tr = document.createElement('tr');
        var start = document.createElement('td');
        var end = document.createElement('td');
        start.textContent = formatNumber(item.start);
        end.className = 'num';
        end.textContent = formatNumber(item.end);
        tr.appendChild(start);
        tr.appendChild(end);
        el.matches.appendChild(tr);
      });
      el['matches-wrap'].hidden = false;
    }

    function find() {
      var wasUsed = Boolean(foundPositions[cfg.id]);
      invalidate();
      if (wasUsed) {
        refreshPredictions();
      }
      var maxStart;
      var state = fileState(cfg.id);
      try {
        if (!state) {
          engine.parseSeed(cfg.seedInput.value);
        }
        if (kills.length === 0) {
          throw new RangeError('Add at least one kill first.');
        }
      } catch (err) {
        showFieldError(el.error, null, err.message);
        return;
      }
      try {
        maxStart = engine.parseInteger(el.limit.value, 'Calls to search', 0, engine.MAX_FIND_LIMIT);
      } catch (err) {
        showFieldError(el.error, el.limit, err.message);
        return;
      }
      var thisJob = { handle: null };
      job = thisJob;
      el.bar.max = maxStart + 1;
      el.bar.value = 0;
      el.progress.hidden = false;
      el.find.disabled = true;
      thisJob.handle = createWorkerJob({
        id: nextJobId++,
        type: 'find',
        mob: cfg.mob,
        seed: cfg.seedInput.value.trim(),
        state: state,
        kills: kills,
        maxStart: maxStart
      }, {
        onProgress: function (p) {
          if (job === thisJob) {
            el.bar.value = p.done;
          }
        },
        onDone: function (result) {
          if (job === thisJob) {
            stopJob();
            showResult(result);
          }
        },
        onError: function (err) {
          if (job === thisJob) {
            stopJob();
            showFieldError(el.error, null, err.message);
          }
        }
      });
    }

    el.weapon.addEventListener('change', renderDrops);
    el.undo.addEventListener('click', function () {
      kills.pop();
      changeKills();
    });
    el.reset.addEventListener('click', function () {
      kills = [];
      changeKills();
    });
    el.form.addEventListener('submit', function (event) {
      event.preventDefault();
      find();
    });
    el.cancel.addEventListener('click', function () {
      stopJob();
      el.result.textContent = 'Search cancelled.';
    });
    el.use.addEventListener('click', function () {
      foundPositions[cfg.id] = match;
      el.use.hidden = true;
      el.stop.hidden = false;
      refreshPredictions();
      showTool(cfg.mob, 'drops');
    });
    el.stop.addEventListener('click', function () {
      delete foundPositions[cfg.id];
      el.use.hidden = false;
      el.stop.hidden = true;
      refreshPredictions();
    });
    cfg.seedInput.addEventListener('input', invalidate);
    renderDrops();
    return { invalidate: invalidate, stopJob: stopJob };
  }

  finders.push(createFinder({
    id: ENDERMAN_ID,
    mob: 'enderman',
    prefix: 'enderman-finder',
    seedInput: enderman.seedInput,
    pastInputs: enderman.pastInputs,
    onPosition: enderman.handleBaseChange,
    drops: [{ key: 'pearls', label: 'pearl', short: 'pearl(s)', base: 1, looting: 1 }],
    hint: 'tap the pearls dropped with the buttons above. takes about 11 kills with Looting III, or 22 without. this is because looting gives more drop options, so finding is easier.'
  }));
  finders.push(createFinder({
    id: BLAZE_ID,
    mob: 'blaze',
    prefix: 'blaze-finder',
    seedInput: blaze.seedInput,
    pastInputs: blaze.pastInputs,
    onPosition: blaze.handleBaseChange,
    drops: [{ key: 'rods', label: 'rod', short: 'rod(s)', base: 1, looting: 1 }],
    hint: 'tap the rods dropped. takes about 11 kills with Looting III, or 22 without. this is because looting gives more drop options, so finding is easier.'
  }));
  finders.push(createFinder({
    id: WITHER_ID,
    mob: 'wither',
    prefix: 'wither-finder',
    seedInput: witherSeedInput,
    pastInputs: [witherPastWithoutInput, witherPastWithInput, witherPastNonPlayerInput],
    onPosition: handleWitherBaseChange,
    drops: [
      { key: 'coal', label: 'Coal', short: 'coal', base: 1, looting: 1 },
      { key: 'bone', label: 'Bones', short: 'bone', base: 2, looting: 1 },
      { key: 'skull', label: 'Skull', short: 'skull', base: 1, looting: 0 }
    ],
    hint: 'takes about 5 kills with Looting III, or 9 without.'
  }));

  window.addEventListener('pagehide', function () {
    finders.forEach(function (finder) {
      finder.stopJob();
    });
    simpleMobs.forEach(function (mob) {
      mob.cancelTableJob();
    });
    cancelWitherTableJob();
    Object.keys(planners).forEach(function (id) {
      planners[id].stopJob();
    });
    if (workerUrl) {
      URL.revokeObjectURL(workerUrl);
      workerUrl = null;
    }
  });

  var seedInputs = [enderman.seedInput, blaze.seedInput, witherSeedInput];
  seedInputs.forEach(function (from) {
    from.addEventListener('input', function () {
      seedInputs.forEach(function (to) {
        if (to.value !== from.value) {
          to.value = from.value;
          to.dispatchEvent(new Event('input'));
        }
      });
    });
  });


  worldFileInput.value = '';
  setSavedWorld(null);
  activateTab('enderman');
  enderman.updateTable();
  blaze.updateTable();
  updateWitherTable();
})();
