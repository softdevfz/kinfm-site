(function (root, factory) {
  'use strict';
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  else if (root.document) core.start(root.document);
})(typeof self === 'undefined' ? this : self, function () {
  'use strict';
  // 24 kHz, 16-bit mono PCM: 2.9 MB a minute, and any number of takes joins without re-encoding.
  const RATE = 24000;
  const MAX_BYTES = 200 * 1024 * 1024; // Same limit as /subir/.
  const WARN_AT = 60 * 60 * RATE;
  const STOP_AT = 68 * 60 * RATE;
  const TEST_MAX = 15 * RATE;
  const STALL = 3; // Seconds without audio before saying so.

  function clock(samples) {
    const total = Math.floor(samples / RATE);
    const two = n => String(n).padStart(2, '0');
    const hours = Math.floor(total / 3600);
    return (hours ? hours + ':' : '') + two(Math.floor(total / 60) % 60) + ':' + two(total % 60);
  }

  function wavHeader(samples) {
    const view = new DataView(new ArrayBuffer(44));
    const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, samples * 2, true);
    return view.buffer;
  }

  // Streaming windowed-sinc resampler. The low-pass keeps sounds above 12 kHz from folding into the voice.
  function resampler(from) {
    const HALF = 24, PHASES = 256;
    const cutoff = Math.min(1, RATE / from) * 0.92;
    const table = [];
    for (let p = 0; p <= PHASES; p++) {
      const taps = new Float32Array(2 * HALF);
      let sum = 0;
      for (let i = 0; i < taps.length; i++) {
        const x = i - HALF + 1 - p / PHASES;
        const sinc = x === 0 ? cutoff : Math.sin(Math.PI * cutoff * x) / (Math.PI * x);
        taps[i] = Math.abs(x) >= HALF ? 0 : sinc * (0.5 + 0.5 * Math.cos(Math.PI * x / HALF));
        sum += taps[i];
      }
      table.push(taps.map(v => v / sum));
    }
    const step = from / RATE;
    let held = new Float32Array(HALF - 1); // Leading silence so the first sample is centred.
    let at = HALF - 1;
    return input => {
      const data = new Float32Array(held.length + input.length);
      data.set(held); data.set(input, held.length);
      const out = [];
      while (Math.floor(at) + HALF < data.length) {
        const base = Math.floor(at), taps = table[Math.round((at - base) * PHASES)];
        let value = 0;
        for (let i = 0; i < taps.length; i++) value += taps[i] * data[base - HALF + 1 + i];
        value = Math.max(-1, Math.min(1, value));
        out.push(Math.round(value * 32767));
        at += step;
      }
      const drop = Math.min(data.length, Math.floor(at) - HALF + 1);
      held = data.slice(drop);
      at -= drop;
      return Int16Array.from(out);
    };
  }

  function join(chunks) {
    const all = new Int16Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const chunk of chunks) { all.set(chunk, at); at += chunk.length; }
    return all;
  }

  // Skipping quickly through cards should not leave a trail of one-second questions.
  function addCard(timeline, entry) {
    const last = timeline[timeline.length - 1];
    if (last && last.type !== 'mark' && last.type !== 'consent' && last.type !== 'continued' && entry.sample - last.sample < RATE) timeline.pop();
    timeline.push(entry);
  }

  function indexText(timeline, copy, total) {
    const lines = timeline.map(item => {
      const label = item.type === 'consent' ? copy.indexConsentEntry : item.type === 'continued' ? copy.indexContinued
        : item.type === 'mark' ? '★ ' + copy.indexMarkLabel + (item.note ? ': ' + item.note : '') : item.text;
      return clock(Math.min(item.sample, total)) + '  ' + label;
    });
    return copy.indexTitle + ' · ' + clock(total) + '\n\n' + lines.join('\n') + '\n';
  }

  function start(document) {
    const window = document.defaultView, navigator = window.navigator;
    const app = document.getElementById('recorder');
    const copy = JSON.parse(document.getElementById('rec-copy').textContent);
    const lang = document.documentElement.lang;
    const get = id => document.getElementById('rec-' + id);
    const fill = (text, values) => text.replace(/\{(\w+)\}/g, (all, key) => key in values ? values[key] : all);
    const size = samples => (samples * 2 / 1e6).toFixed(1);
    const button = (label, action, className = 'line-button') => {
      const node = document.createElement('button');
      node.type = 'button'; node.className = className; node.textContent = label;
      node.addEventListener('click', action);
      return node;
    };
    const steps = [...app.querySelectorAll('[data-step]')];
    const Context = window.AudioContext || window.webkitAudioContext;

    const chosen = [];
    let step = '', db = null, session = null, card = 0;
    let mode = 'idle'; // idle, test or recording
    let context = null, stream = null, source = null, node = null, convert = null;
    let received = 0, takeStart = 0, quietTicks = 0, gapTicks = 0, busy = false, wake = null, warned = false;
    let pending = [], pendingSamples = 0, flushing = Promise.resolve(true), full = false, broken = false, writing = 0, loose = 0;
    let saved = 0, tested = [], testedSamples = 0;
    let freeLock = null, urls = [], downloaded = false, muteTimer = 0;

    function show(name, focus = true) {
      step = name;
      for (const player of [get('audio'), get('test-audio')]) player.pause(); // Never play into an open microphone.
      for (const section of steps) section.hidden = section.dataset.step !== name;
      const heading = steps.find(s => s.dataset.step === name).querySelector('h2');
      if (focus) { heading.focus({preventScroll: true}); app.scrollIntoView({block: 'start'}); }
    }
    function say(text, bad = false) {
      const box = get('message');
      box.hidden = !text; box.classList.toggle('rec-bad', bad); box.textContent = text;
    }
    function makeUrl(blob) { const url = URL.createObjectURL(blob); urls.push(url); return url; }
    function dropUrls() { urls.forEach(url => URL.revokeObjectURL(url)); urls = []; }

    // Storage. Nothing is reported as saved before its transaction completes.
    const request = req => new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });
    const done = tx => new Promise((ok, no) => {
      tx.oncomplete = () => ok(); tx.onabort = tx.onerror = () => no(tx.error || new Error('aborted'));
    });
    async function openStore() {
      if (!window.indexedDB) return null;
      const open = window.indexedDB.open('kinfm-grabadora', 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('sessions', {keyPath: 'id'});
        open.result.createObjectStore('chunks', {keyPath: ['session', 'seq']});
      };
      // Some iPhone versions never answer. Recording in memory is better than a page that does not start.
      const slow = new Promise(give => window.setTimeout(give, 2500, null));
      try { return await Promise.race([request(open), slow]); } catch (error) { return null; }
    }
    // Safari can drop the connection while the page is in the background: reopen it and try once more.
    async function store(work) {
      try { return await work(db); } catch (error) {
        if (error && error.name === 'QuotaExceededError') throw error;
        const again = await openStore();
        if (!again) throw error;
        db = again;
        return work(db);
      }
    }
    const range = id => window.IDBKeyRange.bound([id, 0], [id, Infinity]);
    async function sessions() {
      if (!db) return [];
      const all = await store(base => request(base.transaction('sessions').objectStore('sessions').getAll()));
      return all.filter(s => s.totalSamples > 0).sort((a, b) => b.createdAt - a.createdAt);
    }
    // Another tab may have added to it since the list was drawn.
    const fresh = id => store(base => request(base.transaction('sessions').objectStore('sessions').get(id)));
    async function removeSession(id) {
      await store(base => {
        const tx = base.transaction(['sessions', 'chunks'], 'readwrite');
        tx.objectStore('sessions').delete(id);
        tx.objectStore('chunks').delete(range(id));
        return done(tx);
      });
    }
    async function write() {
      const target = session;
      if (!db || !target) return false;
      const count = pending.length, pcm = join(pending);
      const next = {...target, totalSamples: saved + pcm.length, seq: target.seq + (count ? 1 : 0)};
      try {
        await store(async base => {
          const tx = base.transaction(['sessions', 'chunks'], 'readwrite');
          const finished = done(tx);
          try {
            if (count) tx.objectStore('chunks').put({session: next.id, seq: next.seq, pcm: pcm.buffer});
            tx.objectStore('sessions').put(next);
          } catch (error) { finished.catch(() => {}); tx.abort(); throw error; } // Both or neither.
          await finished;
        });
      } catch (error) {
        // The audio stays in `pending`, so it can still be downloaded or retried.
        broken = true;
        full = Boolean(error) && error.name === 'QuotaExceededError';
        return false;
      }
      broken = false;
      pending.splice(0, count); pendingSamples -= pcm.length;
      target.seq = next.seq; target.totalSamples = saved = next.totalSamples;
      return true;
    }
    function flush() {
      writing++;
      flushing = flushing.then(write, write).finally(() => { writing--; });
      return flushing;
    }
    const recorded = () => saved + pendingSamples;
    // Card changes and notes made while paused or reviewing.
    const keep = () => { if (db && session && mode !== 'recording') flush().catch(() => {}); };
    const atRisk = () => pendingSamples > 0 && !downloaded;
    const unsaved = () => full ? fill(copy.errQuotaFull, {time: clock(saved)}) : copy.errSaveFailed;

    // One tab records at a time: a second one could overwrite or delete the same interview.
    async function lock() {
      if (freeLock || !navigator.locks) return true;
      return new Promise(answer => {
        navigator.locks.request('kinfm-grabadora', {ifAvailable: true}, held => {
          answer(Boolean(held));
          return held && new Promise(free => { freeLock = free; });
        }).catch(() => answer(true));
      });
    }
    function unlock() { if (freeLock) freeLock(); freeLock = null; }

    // Microphone.
    const WORKLET = `registerProcessor('kinfm-tap', class extends AudioWorkletProcessor {
      constructor() { super(); this.data = new Float32Array(2048); this.at = 0; }
      process(inputs) {
        const input = inputs[0][0];
        if (input) for (let i = 0; i < input.length; i++) {
          this.data[this.at++] = input[i];
          if (this.at === this.data.length) { this.port.postMessage(this.data.slice()); this.at = 0; }
        }
        return true;
      }
    });`;
    async function openMic() {
      closeMic();
      const mine = context = new Context(); // Created inside the tap: iPhone requires it.
      const resumed = mine.resume();
      const media = navigator.mediaDevices;
      let input;
      try {
        input = await media.getUserMedia({audio: {channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true}});
      } catch (error) {
        if (error.name !== 'OverconstrainedError') throw error;
        input = await media.getUserMedia({audio: true});
      }
      if (context !== mine) { input.getTracks().forEach(t => t.stop()); throw new Error('superseded'); }
      stream = input;
      await resumed;
      // iPhone suspends the context while it asks for permission.
      if (mine.state !== 'running') await mine.resume();
      if (context !== mine) throw new Error('superseded');
      convert = resampler(mine.sampleRate);
      source = mine.createMediaStreamSource(stream);
      try {
        const url = URL.createObjectURL(new Blob([WORKLET], {type: 'application/javascript'}));
        try { await mine.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
        if (context !== mine) throw new Error('superseded');
        node = new window.AudioWorkletNode(mine, 'kinfm-tap', {numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit'});
        node.port.onmessage = event => heard(event.data);
      } catch (error) {
        if (context !== mine) throw new Error('superseded');
        node = mine.createScriptProcessor(4096, 1, 1);
        node.onaudioprocess = event => heard(event.inputBuffer.getChannelData(0).slice());
      }
      source.connect(node);
      node.connect(mine.destination); // Outputs silence; keeps the graph running.
      received = quietTicks = gapTicks = 0; takeStart = Date.now();
      const track = stream.getAudioTracks()[0];
      track.onended = () => interrupted(copy.errMicCut);
      track.onmute = () => { muteTimer = window.setTimeout(() => interrupted(copy.errInterrupted), 1000); };
      track.onunmute = () => window.clearTimeout(muteTimer);
      mine.onstatechange = () => { if (mine === context && mine.state !== 'running') interrupted(copy.errInterrupted); };
    }
    function closeMic() {
      window.clearTimeout(muteTimer);
      const old = context;
      context = null;
      if (node) { if (node.port) node.port.onmessage = null; node.onaudioprocess = null; node.disconnect(); }
      if (source) source.disconnect();
      if (stream) stream.getTracks().forEach(track => { track.onended = track.onmute = track.onunmute = null; track.stop(); });
      if (old && old.state !== 'closed') old.close().catch(() => {});
      node = source = stream = convert = null;
    }
    function micError(error) {
      closeMic();
      const text = {NotAllowedError: copy.errPermissionDenied, SecurityError: copy.errPermissionDenied,
        NotFoundError: copy.errNoMic, NotReadableError: copy.errMicBusy, AbortError: copy.errMicBusy}[error.name];
      say(text || copy.errGeneric, true);
    }
    function meter(samples) {
      let sum = 0, peak = 0;
      for (const v of samples) { sum += v * v; peak = Math.max(peak, Math.abs(v)); }
      const rms = Math.sqrt(sum / samples.length);
      const level = peak > 0.97 ? 'levelLoud' : rms < 0.0015 ? 'levelSilent' : rms < 0.01 ? 'levelLow' : 'levelGood';
      const width = Math.max(0, Math.min(1, 1 + 20 * Math.log10(rms || 1e-6) / 60));
      for (const box of app.querySelectorAll('.rec-meter')) {
        box.firstElementChild.style.transform = 'scaleX(' + width + ')';
        box.nextElementSibling.textContent = copy[level];
      }
    }
    function heard(samples) {
      if (mode === 'idle' || !convert) return;
      quietTicks = 0;
      received += samples.length / context.sampleRate;
      meter(samples);
      const pcm = convert(samples);
      if (mode === 'test') {
        tested.push(pcm); testedSamples += pcm.length;
        get('test-time').textContent = fill(copy.testingStatus, {time: clock(testedSamples)});
        if (testedSamples >= TEST_MAX) stopTest();
        return;
      }
      pending.push(pcm); pendingSamples += pcm.length;
      paint();
      if ((!db || broken) && !writing && ++loose >= 24) { // Memory only: fewer, larger pieces.
        pending.push(join(pending.splice(-loose)));
        loose = 0;
      }
      if (pendingSamples >= 2 * RATE && !writing && db && !broken) {
        flush().then(ok => { paint(); if (!ok) interrupted(''); });
      }
      if (recorded() >= STOP_AT) return void finish(true);
      if (recorded() >= WARN_AT && !warned) {
        warned = true;
        say(fill(copy.longSessionWarn, {time: clock(recorded()), size: size(recorded())}));
      }
    }
    let hiddenSince = 0;
    // Counts ticks instead of comparing clocks: a throttled page still receives its queued audio afterwards.
    window.setInterval(() => {
      if (mode === 'idle') return;
      quietTicks++;
      gapTicks = (Date.now() - takeStart) / 1000 - received > STALL ? gapTicks + 1 : 0;
      if (quietTicks <= STALL && gapTicks < 2) return;
      if (mode === 'test') { stopTest(); say(copy.errMicCheck, true); return; }
      interrupted(document.hidden || hiddenSince ? copy.errHidden : copy.errMicCut);
    }, 1000);

    async function keepAwake() {
      try { wake = navigator.wakeLock ? await navigator.wakeLock.request('screen') : null; } catch (error) { wake = null; }
      if (mode !== 'recording') return letSleep();
      if (!wake && !document.hidden && get('message').hidden) say(copy.wakeWarn);
    }
    function letSleep() { if (wake) wake.release().catch(() => {}); wake = null; }

    // Preparation.
    function addQuestion(text) {
      const value = text.trim().replace(/\s+/g, ' ');
      const problem = !value ? copy.blankQuestion : chosen.includes(value) ? copy.duplicateQuestion : '';
      get('pick-status').textContent = problem;
      if (problem) return false;
      chosen.push(value);
      paintChosen();
      return true;
    }
    function paintChosen() {
      get('chosen').replaceChildren(...chosen.map((text, i) => {
        const item = document.createElement('li'), label = document.createElement('span');
        label.textContent = text;
        const act = (name, change, disabled) => {
          const control = button(copy[name], () => {
            change(); paintChosen();
            const row = get('chosen').children[Math.min(i, chosen.length - 1)];
            (row ? row.querySelector('button:not(:disabled)') : get('custom')).focus();
          }, 'rec-small');
          control.setAttribute('aria-label', copy[name] + ': ' + text);
          control.disabled = Boolean(disabled);
          return control;
        };
        const move = by => () => { chosen.splice(i, 1); chosen.splice(i + by, 0, text); };
        const actions = document.createElement('span');
        actions.className = 'rec-row';
        actions.append(act('moveUp', move(-1), i === 0), act('moveDown', move(1), i === chosen.length - 1),
          act('removeQuestion', () => chosen.splice(i, 1)));
        item.append(label, actions);
        return item;
      }));
      get('count').textContent = chosen.length ? fill(copy.selectedCount, {count: chosen.length}) : copy.emptyList;
      for (const box of get('topic-list').querySelectorAll('input')) box.checked = chosen.includes(box.value);
    }
    function paintTopic() {
      const topic = copy.topics[Number(get('topic').value)];
      get('topic-list').replaceChildren(...(get('topic').value && topic ? topic[1] : []).map(text => {
        const item = document.createElement('li'), label = document.createElement('label');
        const box = document.createElement('input'), span = document.createElement('span');
        box.type = 'checkbox'; box.value = text; box.checked = chosen.includes(text); span.textContent = text;
        box.addEventListener('change', () => {
          if (box.checked) addQuestion(text);
          else { chosen.splice(chosen.indexOf(text), 1); paintChosen(); }
        });
        label.append(box, span); item.append(label);
        return item;
      }));
    }

    // Sound check: kept in memory only.
    async function startTest() {
      if (busy) return;
      busy = true; say(copy.waitMic);
      dropUrls(); get('test-audio').hidden = true;
      tested = []; testedSamples = 0;
      try {
        await openMic();
        mode = 'test'; say('');
        get('test-start').hidden = true; get('test-stop').hidden = false; get('test-live').hidden = false;
        get('test-stop').focus();
      } catch (error) { micError(error); }
      busy = false;
    }
    function stopTest() {
      if (mode !== 'test') return;
      mode = 'idle';
      closeMic();
      get('test-stop').hidden = true; get('test-live').hidden = true;
      get('test-start').hidden = false; get('test-start').textContent = copy.retryTest;
      if (testedSamples) {
        get('test-audio').src = makeUrl(new Blob([wavHeader(testedSamples), join(tested)], {type: 'audio/wav'}));
        get('test-audio').hidden = false;
        get('test-time').textContent = copy.testReady;
      }
      tested = [];
      get('to-record').textContent = copy.startInterview;
      get('test-start').focus();
    }

    // Recording.
    const cards = () => [{type: 'consent'}, ...session.questions.map(text => ({type: 'question', text})), {type: 'free', text: copy.freeTalkLabel}];
    function newSession(before) {
      const at = before ? before.createdAt : Date.now(), part = before ? before.part + 1 : 1;
      const next = {id: at + '-' + part, lang, createdAt: at, part, questions: before ? before.questions : [...chosen],
        totalSamples: 0, seq: 0, card: 0, timeline: [{type: before ? 'continued' : 'consent', sample: 0}]};
      if (before && card > 0) { next.card = card; next.timeline.push({...cards()[card], sample: 0}); }
      return next;
    }
    async function begin(next, resuming) {
      if (busy) return;
      busy = true; say(copy.waitMic);
      let ready = false;
      try {
        const opened = openMic(); // Before any await, so the browser still sees the tap.
        opened.catch(() => {});
        if (!await lock()) { closeMic(); say(copy.errOtherTab, true); return; }
        await opened;
        if (next && next.seq) next = await fresh(next.id);
        if (next === undefined) { closeMic(); busy = false; await home(); return; }
        await flushing.catch(() => {}); // A note saved in the previous part must land there.
        ready = true;
      } catch (error) {
        if (error.message !== 'superseded') micError(error);
        if (step !== 'record') unlock();
      } finally { if (!ready) busy = false; }
      if (!ready) return;
      say('');
      if (next) {
        dropUrls();
        session = next; saved = session.totalSamples; card = session.card;
        pending = []; pendingSamples = loose = 0; full = broken = false; warned = saved >= WARN_AT;
      }
      downloaded = false;
      mode = 'recording'; hiddenSince = document.hidden ? Date.now() : 0;
      busy = false;
      keepAwake();
      if (step !== 'record') show('record');
      if (!db) say(copy.errStorageUnavailable, true);
      else if (navigator.storage && navigator.storage.estimate) {
        navigator.storage.estimate().then(({quota, usage}) => {
          if (quota - usage < 25e6 && mode === 'recording') say(copy.errQuotaLow, true);
        }).catch(() => {});
        if (navigator.storage.persist && !resuming) navigator.storage.persist().catch(() => {});
      }
      paintCard(); paint();
      if (resuming) get('pause').focus();
    }
    async function interrupted(reason) {
      if (mode !== 'recording') { if (mode === 'test') stopTest(); return; }
      mode = 'idle';
      letSleep(); closeMic();
      paint();
      const ok = await flush();
      paint();
      if (mode !== 'idle' || step !== 'record') return;
      const text = reason || copy.statusPaused + '. ' + copy.savedUntil;
      say(!db ? copy.pausedMemory : ok ? fill(text, {time: clock(saved)}) : unsaved(), true);
      get('pause').focus();
    }
    async function togglePause() {
      if (busy) return;
      if (mode === 'recording') {
        mode = 'idle'; busy = true;
        letSleep(); closeMic(); say(''); paint();
        if (!await flush() && db) say(unsaved(), true);
        busy = false;
        paint();
      } else await begin(null, true);
    }
    function paint() {
      if (!session) return;
      const on = mode === 'recording';
      const state = get('state'), text = on ? copy.statusRecording : copy.statusPaused;
      if (state.textContent !== text) state.textContent = text;
      get('live').classList.toggle('rec-on', on);
      get('time').textContent = clock(recorded());
      get('saved').textContent = !db || (broken && on) ? copy.savingMemoryOnly : saved ? fill(copy.savedUntil, {time: clock(saved)}) : copy.notSavedYet;
      get('pause').textContent = on ? copy.btnPause : copy.btnResume;
      get('mark').disabled = !on;
    }
    function paintCard() {
      const all = cards(), current = all[card];
      get('card-label').textContent = current.type === 'consent' ? copy.consentCardTitle
        : current.type === 'free' ? copy.freeTalkLabel : fill(copy.questionOf, {n: card, total: session.questions.length});
      get('card-text').textContent = current.type === 'consent' ? copy.consentCardPrompt
        : current.type === 'free' ? copy.freeTalkCard : current.text;
      get('card').classList.toggle('rec-long', current.type !== 'question');
      get('prev').disabled = card === 0;
      get('next').disabled = card === all.length - 1;
    }
    function turn(by) {
      const all = cards();
      card = Math.max(0, Math.min(all.length - 1, card + by));
      session.card = card;
      const line = session.timeline, last = line[line.length - 1];
      if (all[card].type !== 'consent') addCard(line, {...all[card], sample: recorded()});
      else if (line.length > 1 && last.type !== 'mark' && recorded() - last.sample < RATE) line.pop(); // Tapped by mistake.
      else if (line.length > 1) line.push({type: 'consent', sample: recorded()});
      paintCard();
      keep();
      get('card').focus();
    }
    function mark() {
      const sample = recorded();
      session.timeline.push({type: 'mark', sample, note: ''});
      get('mark-status').textContent = fill(copy.markAdded, {time: clock(sample)});
    }

    async function finish(limit = false) {
      if (!session || step !== 'record' || (busy && !limit)) return;
      busy = true;
      mode = 'idle';
      letSleep(); closeMic(); say('');
      const ok = await flush();
      if (!recorded()) { unlock(); session = null; busy = false; show('prepare'); return; }
      let read = false;
      try { read = await review(); } catch (error) { busy = false; return say(copy.errGeneric, true); } // Nothing is discarded: try again.
      busy = false;
      if (!read) say(copy.errGeneric, true);
      else if (!db) say(copy.savingMemoryOnly, true);
      else if (!ok) say(unsaved(), true);
      else if (limit) say(fill(copy.maxSizePaused, {size: size(recorded()), part: session.part + 1}));
    }

    // Review: the file is assembled from the stored pieces plus anything still in memory.
    async function review() {
      dropUrls();
      const parts = [];
      let samples = 0, read = true;
      const add = list => {
        if (!list.length) return;
        parts.push(new Blob(list));
        samples += list.reduce((n, piece) => n + piece.byteLength / 2, 0);
      };
      if (db && session.seq) {
        try { // About 10 MB at a time, so an hour never sits in memory at once.
          for (let from = 1; from <= session.seq; from += 100) {
            const bounds = window.IDBKeyRange.bound([session.id, from], [session.id, Math.min(from + 99, session.seq)]);
            const rows = await store(base => request(base.transaction('chunks').objectStore('chunks').getAll(bounds)));
            add(rows.map(row => row.pcm));
          }
        } catch (error) { read = false; }
        if (!read && !pending.length) throw new Error('unreadable');
      }
      for (let i = 0; i < pending.length; i += 100) add(pending.slice(i, i + 100));
      const file = new Blob([wavHeader(samples), ...parts], {type: 'audio/wav'});
      const url = makeUrl(file);
      const when = new Date(session.createdAt), two = n => String(n).padStart(2, '0');
      const stamp = [when.getFullYear(), two(when.getMonth() + 1), two(when.getDate())].join('-') + '-' + two(when.getHours()) + two(when.getMinutes());
      const part = session.part > 1 || samples >= STOP_AT ? '-' + session.part : '';
      get('audio').preload = file.size > 50e6 ? 'none' : 'metadata';
      get('audio').src = url;
      get('download').href = url;
      get('download').download = copy.filePrefix + '-' + stamp + part + '.wav';
      shared = new File([file], get('download').download, {type: 'audio/wav'});
      let can = false;
      try { can = Boolean(navigator.canShare && navigator.canShare({files: [shared]})); } catch (error) { can = false; }
      get('share').hidden = !can;
      get('download').textContent = part ? fill(copy.downloadPartAudio, {part: session.part}) : copy.downloadAudio;
      get('index-download').download = copy.indexFilePrefix + '-' + stamp + part + '.txt';
      get('summary').textContent = fill(file.size <= MAX_BYTES ? copy.reviewSummary : copy.reviewSummaryLarge, {time: clock(samples), size: size(samples)});
      get('part').hidden = samples < STOP_AT;
      get('part').textContent = fill(copy.startNextPart, {part: session.part + 1});
      get('more').hidden = samples >= STOP_AT;
      get('delete-ask').hidden = false; get('delete-confirm').hidden = true;
      get('notes').replaceChildren(...session.timeline.filter(item => item.type === 'mark').map(item => {
        const label = document.createElement('label'), input = document.createElement('input');
        label.textContent = fill(copy.indexNoteLabel, {time: clock(item.sample)});
        input.type = 'text'; input.maxLength = 200; input.autocomplete = 'off'; input.placeholder = copy.markNotePlaceholder;
        input.value = item.note;
        input.addEventListener('input', () => { item.note = input.value.trim(); paintIndex(samples); });
        input.addEventListener('change', keep);
        label.append(input);
        return label;
      }));
      paintIndex(samples);
      show('review');
      return read;
    }
    let indexUrl = '', shared = null;
    function paintIndex(samples) {
      const text = indexText(session.timeline, copy, samples);
      get('index').value = text;
      get('index').rows = Math.min(14, text.split('\n').length);
      if (indexUrl) URL.revokeObjectURL(indexUrl);
      get('index-download').href = indexUrl = URL.createObjectURL(new Blob(['\ufeff' + text], {type: 'text/plain;charset=utf-8'}));
    }

    // Saved recordings, offered on every visit until they are deleted.
    async function home(focus = true) {
      await flushing.catch(() => {});
      const own = Boolean(freeLock); // Its release takes a moment to show up in the query.
      closeMic(); dropUrls(); unlock();
      session = shared = null; mode = 'idle'; pending = []; pendingSamples = saved = loose = 0; downloaded = false;
      let kept = [];
      try { kept = await sessions(); } catch (error) { /* The preparation step still works. */ }
      const locked = !own && navigator.locks && kept.length ? (await navigator.locks.query()).held.some(l => l.name === 'kinfm-grabadora') : false;
      if (!kept.length) return show('prepare', focus);
      if (locked) say(copy.errOtherTab, true);
      get('kept').replaceChildren(...kept.map(item => {
        const row = document.createElement('li'), text = document.createElement('p'), actions = document.createElement('div');
        text.textContent = new Date(item.createdAt).toLocaleString(lang, {dateStyle: 'medium', timeStyle: 'short'}) 
          + (item.part > 1 ? ' · ' + fill(copy.partLabel, {part: item.part}) : '') + ' · ' + clock(item.totalSamples);
        actions.className = 'rec-row';
        const open = async then => {
          if (busy) return;
          busy = true;
          const mine = await lock();
          busy = false;
          if (!mine) return say(copy.errOtherTab, true);
          say('');
          return then();
        };
        const load = now => { session = now; saved = now.totalSamples; card = now.card; pending = []; pendingSamples = 0; };
        const ask = document.createElement('div');
        ask.hidden = true;
        const prompt = document.createElement('p');
        prompt.textContent = copy.deleteConfirmPrompt;
        const yes = button(copy.deleteConfirmYes, () => open(async () => {
          try { await removeSession(item.id); } catch (error) { return say(copy.errGeneric, true); }
          await home(); say(copy.deletedStatus);
        }));
        const del = button(copy.recoveryDelete, () => { ask.hidden = false; yes.focus(); });
        ask.append(prompt, yes, button(copy.deleteConfirmCancel, () => { ask.hidden = true; del.focus(); }));
        const resume = button(copy.recoveryResume, () => begin(item, true), 'button');
        resume.hidden = item.totalSamples >= STOP_AT;
        actions.append(resume, button(copy.recoveryFinish, () => open(async () => {
          const now = await fresh(item.id);
          if (!now) return home();
          load(now);
          try { await review(); } catch (error) { await home(); say(copy.errGeneric, true); }
        })), del);
        for (const control of actions.children) control.disabled = locked;
        row.append(text, actions, ask);
        return row;
      }));
      show('recovery', focus);
    }

    const on = (id, action) => get(id).addEventListener('click', action);
    on('quick', () => { const missing = copy.quick.filter(q => !chosen.includes(q)); missing.forEach(addQuestion); });
    get('topic').addEventListener('change', paintTopic);
    const addCustom = () => { if (addQuestion(get('custom').value)) get('custom').value = ''; get('custom').focus(); };
    on('custom-add', addCustom);
    get('custom').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); addCustom(); } });
    on('to-consent', () => { say(''); show('consent'); });
    on('back', () => { say(''); show('prepare'); });
    const permitted = then => () => {
      if (!get('agreed').checked) { say(copy.consentNeeded, true); get('agreed').focus(); return; }
      say(''); then();
    };
    get('agreed').addEventListener('change', () => { if (get('agreed').checked) say(''); });
    on('to-test', permitted(() => show('test')));
    on('skip', permitted(() => begin(newSession())));
    on('test-start', startTest);
    on('test-stop', stopTest);
    on('to-record', () => { if (mode === 'test') { mode = 'idle'; tested = []; stopLive(); } begin(newSession()); });
    function stopLive() { get('test-stop').hidden = get('test-live').hidden = true; get('test-start').hidden = false; }
    on('prev', () => turn(-1));
    on('next', () => turn(1));
    on('mark', mark);
    on('pause', togglePause);
    on('finish', () => finish());
    on('add', () => {
      const input = get('add-text'), value = input.value.trim().replace(/\s+/g, ' ');
      if (!value) return input.focus();
      session.questions.splice(Math.min(card, session.questions.length), 0, value);
      input.value = ''; get('add-box').open = false;
      if (card > session.questions.length - 1) { card = session.questions.length - 1; }
      turn(1);
    });
    on('more', () => begin(null, false));
    on('part', () => {
      if (atRisk()) return void say(copy.errSaveFailed, true);
      begin(newSession(session), false);
    });
    on('download', () => { downloaded = true; });
    on('share', async () => {
      try { await navigator.share({files: [shared]}); downloaded = true; } catch (error) { /* Closed without sharing. */ }
    });
    on('index-copy', async () => {
      const status = get('copy-status');
      try { await navigator.clipboard.writeText(get('index').value); status.textContent = copy.indexCopied; }
      catch (error) { status.textContent = copy.copyManualLabel; get('index').focus(); get('index').select(); }
    });
    on('delete-ask', () => { get('delete-ask').hidden = true; get('delete-confirm').hidden = false; get('delete-yes').focus(); });
    on('delete-no', () => { get('delete-ask').hidden = false; get('delete-confirm').hidden = true; get('delete-ask').focus(); });
    on('delete-yes', async () => {
      const gone = session;
      await flushing.catch(() => {});
      session = null; // From here nothing can write it back.
      try { if (db) await removeSession(gone.id); } catch (error) { session = gone; return say(copy.errGeneric, true); }
      get('audio').removeAttribute('src');
      get('notes').replaceChildren(); get('index').value = '';
      await home(); say(copy.deletedStatus);
    });
    on('again', () => { if (atRisk()) return void say(copy.errSaveFailed, true); say(''); home(); });
    on('new', () => { say(''); show('prepare'); });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { hiddenSince = Date.now(); if (db && session) flush().then(paint, () => {}); return; }
      if (mode === 'recording') keepAwake();
      window.setTimeout(() => { if (!document.hidden) hiddenSince = 0; }, 6000);
    });
    window.addEventListener('pagehide', () => { if (db && session) flush().catch(() => {}); });
    window.addEventListener('beforeunload', event => {
      if (mode === 'recording' || (session && atRisk())) { event.preventDefault(); event.returnValue = ''; }
    });

    (async () => {
      const able = window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && Context;
      if (!able) {
        get('unsupported').hidden = false;
        if (!window.isSecureContext) get('unsupported-text').textContent = copy.insecureContextError;
        return;
      }
      paintChosen();
      db = await openStore();
      get('static').hidden = true;
      app.hidden = false;
      await home(false);
    })();
  }

  return {RATE, MAX_BYTES, STOP_AT, clock, wavHeader, resampler, addCard, indexText, start};
});
