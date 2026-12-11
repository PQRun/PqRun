/*
 * PQRun demo — 100 validators, one browser tab, quantum-proof votes.
 *
 * Faithful Votor (Alpenglow) simulation:
 *   fast path: >=80% stake in one round; slow path: two rounds at 60%;
 *   20+20 resilience (adversarial + offline); below 60% honest voting
 *   stake the chain stalls and the UI says so.
 * In Quantumglow / Quantum Attack modes every vote is a REAL XMSS
 * signature (pqrun-xmss library code, demo params n=24 w=16 h=5),
 * signed and verified in this tab. Alpenglow mode simulates today's
 * BLS votes (no XMSS) so the certificate-size contrast is honest.
 */
(function () {
  'use strict';
  var XMSS = window.PQRunXMSS;
  var PARAMS = XMSS.createParams({ n: 24, w: 16, h: 5 }); // 32 sigs/key, fast keygen
  var SIG_SIZE = XMSS.signatureSize(PARAMS);
  var N = 100;
  var enc = new TextEncoder();

  // ---------------- state ----------------
  var state = {
    mode: 'quantumglow', // alpenglow | quantumglow | attack
    running: true,
    speed: 1,
    slot: 459653000,
    stakeMode: 'equal',
    adversaryPct: 0,
    latency: 60,
    validators: [],
    ecBroken: 0,          // attack mode: EC validators broken so far
    ecStalledLogged: false,
    verifiedTotal: 0,
    phase: 'keygen',      // keygen | propose | vote | finalize | stall | gap
    phaseT: 0,
    votes: [],            // {v, arriveAt, done}
    cryptoQueue: [],
    cryptoMsThisSlot: 0,
    certSigs: 0,
    votingStake: 0,
    path: '—',
    finalityMs: null,
    leaderIdx: 0,
    pulses: [],
    flash: 0,
    lastFrame: 0
  };

  // deterministic pseudo-random for stake skew / jitter
  var seed = 123456789;
  function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }

  // ---------------- DOM ----------------
  function $(id) { return document.getElementById(id); }
  var canvas = $('mesh'), ctx = canvas.getContext('2d');
  var els = {
    title: $('stage-title'), stall: $('stall-banner'),
    slot: $('st-slot'), finality: $('st-finality'), stake: $('st-stake'),
    path: $('st-path'), certSigs: $('cert-sigs'), certName: $('cert-name'),
    certBytes: $('cert-bytes'), certBar: $('cert-bar'), certNote: $('cert-note'),
    crypto: $('st-crypto'), verified: $('st-verified'), sigsize: $('st-sigsize'),
    log: $('log'), overlay: $('keygen-overlay'),
    kgBar: $('keygen-bar'), kgCount: $('keygen-count'),
    advVal: $('adv-val'), latVal: $('lat-val'),
    labels: $('scene-labels'), labelEc: $('label-ec'),
    labelXmss: $('label-xmss'), orbitHint: $('orbit-hint')
  };

  // 3D presentation layer (Three.js). Falls back to the 2D canvas
  // below if WebGL/Three.js is unavailable — simulation is identical.
  var scene3dActive = false;
  try {
    scene3dActive = !!(window.PQRunScene && window.PQRunScene.init($('scene3d')));
  } catch (e) { scene3dActive = false; }
  if (scene3dActive) {
    canvas.style.display = 'none';
    els.orbitHint.classList.remove('hidden');
  }
  els.sigsize.textContent = SIG_SIZE.toLocaleString() + ' B (XMSS n=24,w=16,h=5)';

  function log(html, cls) {
    var li = document.createElement('li');
    if (cls) li.className = cls;
    li.innerHTML = html;
    els.log.insertBefore(li, els.log.firstChild);
    while (els.log.children.length > 8) els.log.removeChild(els.log.lastChild);
  }

  // ---------------- validators ----------------
  function assignStakes() {
    var weights = [];
    for (var i = 0; i < N; i++) {
      weights.push(state.stakeMode === 'equal' ? 1 : 1 / (1 + i * 0.085));
    }
    if (state.stakeMode === 'skewed') {
      // shuffle so big validators are not clustered
      for (var j = weights.length - 1; j > 0; j--) {
        var k = Math.floor(rnd() * (j + 1));
        var t = weights[j]; weights[j] = weights[k]; weights[k] = t;
      }
    }
    var total = weights.reduce(function (a, b) { return a + b; }, 0);
    state.validators.forEach(function (v, i) { v.stake = weights[i] / total; });
    assignAdversaries();
  }

  function assignAdversaries() {
    var sorted = state.validators.slice().sort(function (a, b) { return b.stake - a.stake; });
    var acc = 0, target = state.adversaryPct / 100;
    sorted.forEach(function (v) {
      v.adversary = acc < target;
      if (v.adversary) acc += v.stake;
    });
  }

  function honestVotingStake() {
    return state.validators.reduce(function (s, v) {
      return s + (!v.dead && !v.adversary ? v.stake : 0);
    }, 0);
  }

  // Progressive keygen so the page stays alive; stagger leaf index so
  // rekeys spread out instead of all 100 trees exhausting on one slot.
  function generateKeys(done) {
    var i = 0;
    function chunk() {
      var end = Math.min(N, i + 4);
      for (; i < end; i++) {
        var kp = XMSS.keygen(PARAMS);
        kp.index = (i * 7) % PARAMS.leaves; // skip leaves, never reuse
        state.validators.push({
          id: i, kp: kp, pk: XMSS.publicKey(kp),
          stake: 0.01, dead: false, adversary: false,
          voted: false, voteAt: 0, glow: 0
        });
      }
      els.kgBar.style.width = i + '%';
      els.kgCount.textContent = i + ' / ' + N;
      if (i < N) setTimeout(chunk, 0);
      else { assignStakes(); done(); }
    }
    chunk();
  }

  // ---------------- crypto queue (real XMSS, budgeted per frame) ----------------
  function queueVoteCrypto(v, msgBytes) {
    state.cryptoQueue.push({ v: v, msg: msgBytes });
  }
  function processCrypto(budgetMs) {
    var start = performance.now();
    while (state.cryptoQueue.length && performance.now() - start < budgetMs) {
      var job = state.cryptoQueue.shift();
      var v = job.v;
      var t0 = performance.now();
      if (v.kp.index >= v.kp.maxIndex) {
        v.kp = XMSS.keygen(PARAMS);
        v.pk = XMSS.publicKey(v.kp);
        log('Validator #' + v.id + ' <b>rekeyed</b> — XMSS tree exhausted (32 leaves), fresh keypair');
      }
      var sig = XMSS.sign(v.kp, job.msg);
      var ok = XMSS.verify(v.pk, job.msg, sig);
      state.cryptoMsThisSlot += performance.now() - t0;
      if (ok) {
        state.verifiedTotal++;
        state.certSigs++;
      } else {
        log('Validator #' + v.id + ' signature <b>FAILED verification</b>', 'bad');
      }
    }
    els.verified.textContent = state.verifiedTotal.toLocaleString();
  }

  // ---------------- slot engine ----------------
  function slotDuration() { return 1700 / state.speed; }

  function startSlot() {
    state.slot++;
    state.phase = 'propose';
    state.phaseT = 0;
    state.certSigs = 0;
    state.cryptoMsThisSlot = 0;
    state.finalityMs = null;
    // leader rotates among alive honest validators
    var alive = state.validators.filter(function (v) { return !v.dead && !v.adversary; });
    var leader = alive.length ? alive[state.slot % alive.length] : state.validators[0];
    state.leaderIdx = leader.id;

    var voting = honestVotingStake();
    state.votingStake = voting;
    var blockId = Math.floor(rnd() * 0xffffff).toString(16);
    state.blockId = blockId;

    // schedule votes
    var waveMs = Math.min(1200, Math.max(260, state.latency * 4)) / state.speed;
    state.votes = [];
    state.validators.forEach(function (v) {
      v.voted = false;
      if (!v.dead && !v.adversary) {
        state.votes.push({ v: v, arriveAt: 180 / state.speed + rnd() * waveMs, done: false });
      }
    });

    if (voting >= 0.80) state.path = 'Fast · 1 round';
    else if (voting >= 0.60) state.path = 'Slow · 2 rounds';
    else state.path = 'Stalled';

    // simulated finality from latency + path (Alpenglow target ~100-150ms)
    if (voting >= 0.80) state.finalityMs = Math.round(state.latency * 2 + 10 + rnd() * 25);
    else if (voting >= 0.60) state.finalityMs = Math.round(state.latency * 4 + 15 + rnd() * 30);

    updateStats();
  }

  function finalizeSlot() {
    var votingPct = Math.round(state.votingStake * 100);
    if (state.path === 'Stalled') {
      els.stall.classList.remove('hidden');
      els.stall.textContent = 'CHAIN STALLED — honest voting stake ' + votingPct +
        '% is below the 60% finality threshold. Revive validators or lower adversary stake.';
      log('Slot ' + state.slot + ' <b>STALLED</b> — only ' + votingPct + '% honest stake voting', 'bad');
      state.phase = 'stall';
    } else {
      els.stall.classList.add('hidden');
      state.flash = 1;
      var cert = certBytes();
      log('Slot ' + state.slot + ' <b>finalized</b> · ' + state.path.split(' ')[0].toLowerCase() +
        ' path · ' + votingPct + '% stake · ' + state.finalityMs + 'ms · cert ' +
        cert.label);
      state.phase = 'finalize';
    }
    state.phaseT = 0;
    updateStats();
  }

  function certBytes() {
    if (state.mode === 'alpenglow') {
      return { bytes: 1000, label: '~1,000 B BLS aggregate', sigs: state.votes.length + ' BLS votes → 1 aggregate' };
    }
    var bytes = state.certSigs * SIG_SIZE;
    return {
      bytes: bytes,
      label: state.certSigs + ' XMSS sigs (' + bytes.toLocaleString() + ' B)',
      sigs: state.certSigs + ' XMSS signatures'
    };
  }

  function updateStats() {
    els.slot.textContent = state.slot.toLocaleString();
    els.finality.textContent = state.finalityMs === null ? '—' : state.finalityMs;
    els.stake.textContent = Math.round(state.votingStake * 100);
    els.path.textContent = state.path;
    var cert = certBytes();
    els.certSigs.textContent = cert.sigs;
    els.certBytes.textContent = cert.bytes.toLocaleString() + ' B';
    els.certBar.style.width = Math.max(2, Math.min(100, cert.bytes / 1200)) + '%';
    els.crypto.textContent = state.mode === 'alpenglow'
      ? 'simulated (BLS)'
      : state.cryptoMsThisSlot.toFixed(1) + ' ms';
  }

  // ---------------- quantum attack progression ----------------
  function advanceAttack() {
    if (state.mode !== 'attack') return;
    if (state.ecBroken < N) {
      state.ecBroken = Math.min(N, state.ecBroken + 2 + Math.floor(rnd() * 3));
      var ecStake = Math.round((N - state.ecBroken) / N * 100);
      if (ecStake < 60 && !state.ecStalledLogged) {
        state.ecStalledLogged = true;
        log('EC/BLS chain <b>STALLED</b> — quantum attacker broke ' + state.ecBroken +
          ' validators, honest stake ' + ecStake + '%', 'bad');
      } else if (state.ecBroken >= N) {
        log('EC/BLS chain <b>fully compromised</b> — every elliptic-curve key broken', 'bad');
      } else if (state.ecBroken % 25 < 5) {
        log('Quantum attacker broke ' + state.ecBroken + ' EC validators…', 'warn');
      }
    }
  }

  // ---------------- main loop ----------------
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(100, now - (state.lastFrame || now));
    state.lastFrame = now;
    state.lastDt = dt;
    state.pulses = state.pulses.filter(function (p) { return p.t < 1; });
    state.pulses.forEach(function (p) { p.t += 0.045 * state.speed; });
    draw(now);
    if (!state.running || state.phase === 'keygen') return;

    state.phaseT += dt;
    processCrypto(12);

    if (state.phase === 'propose' && state.phaseT > 220 / state.speed) {
      state.phase = 'vote'; state.phaseT = 0;
    } else if (state.phase === 'vote') {
      var allDone = true;
      state.votes.forEach(function (vote) {
        if (!vote.done && state.phaseT >= vote.arriveAt) {
          vote.done = true;
          vote.v.voted = true;
          vote.v.glow = 1;
          spawnPulse(vote.v);
          if (state.mode !== 'alpenglow') {
            queueVoteCrypto(vote.v, enc.encode(
              'PQRun/vote|slot=' + state.slot + '|block=' + state.blockId));
          } else {
            state.certSigs++;
          }
        }
        if (!vote.done) allDone = false;
      });
      updateStats();
      if (allDone && state.cryptoQueue.length === 0) finalizeSlot();
      else if (state.phaseT > slotDuration()) finalizeSlot(); // safety
    } else if (state.phase === 'finalize' || state.phase === 'stall') {
      if (state.phaseT > 650 / state.speed) {
        advanceAttack();
        startSlot();
      }
    }
    state.validators.forEach(function (v) { v.glow = Math.max(0, v.glow - dt / 500); });
    state.flash = Math.max(0, state.flash - dt / 700);
  }

  // ---------------- canvas ----------------
  var W = 0, H = 0, DPR = 1;
  function resize() {
    if (scene3dActive) window.PQRunScene.resize();
    var rect = canvas.parentElement.getBoundingClientRect();
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = rect.width; H = rect.height;
    canvas.width = W * DPR; canvas.height = H * DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  window.addEventListener('resize', resize);

  // phyllotaxis positions for a cluster centered (cx, cy) radius R
  function clusterPos(i, cx, cy, R) {
    var golden = Math.PI * (3 - Math.sqrt(5));
    var r = R * Math.sqrt((i + 0.5) / N);
    var a = i * golden;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  }

  function spawnPulse(v) {
    state.pulses.push({ v: v, t: 0 });
    if (state.pulses.length > 220) state.pulses.shift();
  }

  function drawCluster(cx, cy, R, opts) {
    // opts: {ec:bool} — EC cluster is visual-only in attack mode
    var now = performance.now();
    for (var i = 0; i < N; i++) {
      var v = state.validators[i];
      var p = clusterPos(i, cx, cy, R);
      if (!opts.ec) { v.x = p.x; v.y = p.y; v.cx = cx; v.cy = cy; }
      var radius = 3 + Math.sqrt(v.stake * N) * 2.6;
      var color;
      if (opts.ec) {
        color = i < state.ecBroken ? '#f0544f' : (v.voted ? '#5ea8ff' : '#4a5468');
      } else if (v.dead) color = '#3d1a18';
      else if (v.adversary) color = '#f5b544';
      else if (i === state.leaderIdx) color = '#5ea8ff';
      else if (v.voted) color = '#2ee6a8';
      else color = '#4a5468';

      ctx.beginPath();
      ctx.arc(p.x, p.y, radius + v.glow * 3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.globalAlpha = v.dead && !opts.ec ? 0.85 : 1;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (v.dead && !opts.ec) {
        ctx.strokeStyle = '#f0544f'; ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(p.x - radius, p.y - radius); ctx.lineTo(p.x + radius, p.y + radius);
        ctx.moveTo(p.x + radius, p.y - radius); ctx.lineTo(p.x - radius, p.y + radius);
        ctx.stroke();
      }
      if (opts.ec && i < state.ecBroken) {
        ctx.strokeStyle = '#ffd9d7'; ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(p.x - radius, p.y - radius); ctx.lineTo(p.x + radius, p.y + radius);
        ctx.moveTo(p.x + radius, p.y - radius); ctx.lineTo(p.x - radius, p.y + radius);
        ctx.stroke();
      }
    }
    // center certificate node
    var pulse = 1 + state.flash * 0.9 + Math.sin(now / 600) * 0.05;
    ctx.beginPath();
    ctx.arc(cx, cy, 13 * pulse, 0, Math.PI * 2);
    ctx.fillStyle = opts.ec
      ? (state.ecBroken > 40 ? '#451b19' : '#16283f')
      : (state.path === 'Stalled' ? '#451b19' : '#123b2e');
    ctx.fill();
    ctx.strokeStyle = opts.ec ? '#5ea8ff' : '#2ee6a8';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#e8ecf3';
    ctx.font = '700 10px ' + getComputedStyle(document.body).getPropertyValue('--mono');
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(opts.ec ? 'BLS' : 'XMSS', cx, cy);
  }

  function draw(now) {
    if (scene3dActive) {
      if (state.mode === 'attack') {
        var ecStake = Math.max(0, 100 - state.ecBroken);
        els.labels.classList.remove('hidden');
        els.labelEc.textContent = 'Elliptic-curve validators (BLS) — ' + ecStake +
          '% honest stake' + (ecStake < 60 ? ' · STALLED' : '');
        els.labelXmss.textContent = 'XMSS validators (Quantumglow) — finalizing';
      } else {
        els.labels.classList.add('hidden');
      }
      window.PQRunScene.render(state, state.lastDt || 16);
      return;
    }
    if (!W) resize();
    ctx.clearRect(0, 0, W, H);
    // subtle grid
    ctx.strokeStyle = 'rgba(35,42,56,0.35)';
    ctx.lineWidth = 1;
    for (var gx = 0; gx < W; gx += 44) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke(); }
    for (var gy = 0; gy < H; gy += 44) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke(); }

    if (state.mode === 'attack') {
      var R = Math.min(W / 4.4, H / 2.35);
      drawCluster(W * 0.26, H * 0.52, R, { ec: true });
      drawCluster(W * 0.74, H * 0.52, R, { ec: false });
      ctx.font = '700 14px ' + getComputedStyle(document.body).getPropertyValue('--sans');
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f0544f';
      var ecStake = Math.max(0, 100 - state.ecBroken);
      ctx.fillText('Elliptic-curve validators (BLS) — ' + ecStake + '% honest stake' +
        (ecStake < 60 ? ' · STALLED' : ''), W * 0.26, 30);
      ctx.fillStyle = '#2ee6a8';
      ctx.fillText('XMSS validators (Quantumglow) — finalizing', W * 0.74, 30);
    } else {
      var R2 = Math.min(W / 2.25, H / 2.2);
      drawCluster(W / 2, H / 2, R2, { ec: false });
    }

    // vote pulses travelling to certificate center
    state.pulses.forEach(function (p) {
      var v = p.v;
      if (v.x === undefined) return;
      var x = v.x + (v.cx - v.x) * p.t;
      var y = v.y + (v.cy - v.y) * p.t;
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(46,230,168,' + (1 - p.t) + ')';
      ctx.fill();
    });
  }

  // ---------------- controls ----------------
  var TITLES = {
    alpenglow: 'Alpenglow consensus (live on mainnet since Oct 2026) — BLS votes simulated, ~1,000-byte aggregate certificate. Fast, but elliptic-curve: a large quantum computer breaks it.',
    quantumglow: 'Quantumglow consensus — every vote is a real XMSS signature, signed and verified in this tab. Hash-based: Shor\'s algorithm does not apply.',
    attack: 'Quantum attack, side by side: the attacker breaks elliptic-curve keys one by one. The XMSS side keeps finalizing — same slots, same network.'
  };
  function setMode(mode) {
    state.mode = mode;
    ['alpenglow', 'quantumglow', 'attack'].forEach(function (m) {
      $('mode-' + m).classList.toggle('active', m === mode);
    });
    els.title.textContent = TITLES[mode];
    els.certName.textContent = mode === 'alpenglow' ? 'BLS aggregate certificate' : 'XMSS signatures';
    els.certNote.textContent = mode === 'alpenglow'
      ? 'BLS aggregation compresses 100 votes into ~1,000 bytes. Beautiful — and quantum-vulnerable. Switch to Quantumglow to see the honest price of safety.'
      : 'Hash-based signatures are big. That is the honest price of quantum safety — Anza\'s Ax scheme is designed to shrink this toward packet size.';
    if (mode === 'attack') {
      state.ecBroken = 0;
      state.ecStalledLogged = false;
      log('Quantum attack started — attacker is breaking EC keys…', 'warn');
    }
    if (state.phase !== 'keygen') startSlot();
  }
  $('mode-alpenglow').addEventListener('click', function () { setMode('alpenglow'); });
  $('mode-quantumglow').addEventListener('click', function () { setMode('quantumglow'); });
  $('mode-attack').addEventListener('click', function () { setMode('attack'); });

  $('btn-pause').addEventListener('click', function () {
    state.running = !state.running;
    this.textContent = state.running ? 'Pause' : 'Resume';
  });
  document.querySelectorAll('.speed-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.speed-btn').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      state.speed = parseFloat(btn.dataset.speed);
    });
  });

  $('btn-kill30').addEventListener('click', function () {
    var alive = state.validators.filter(function (v) { return !v.dead; });
    var killed = 0;
    while (killed < 30 && alive.length) {
      var idx = Math.floor(Math.random() * alive.length);
      alive.splice(idx, 1)[0].dead = true;
      killed++;
    }
    var deadStake = Math.round(state.validators.reduce(function (s, v) {
      return s + (v.dead ? v.stake : 0);
    }, 0) * 100);
    log('Killed ' + killed + ' validators — offline stake now ' + deadStake + '%', 'warn');
    if (state.phase !== 'keygen') startSlot();
  });
  $('btn-revive').addEventListener('click', function () {
    state.validators.forEach(function (v) { v.dead = false; });
    if (state.mode === 'attack') { state.ecBroken = 0; state.ecStalledLogged = false; }
    log('All validators revived');
    if (state.phase !== 'keygen') startSlot();
  });

  $('adv-slider').addEventListener('input', function () {
    state.adversaryPct = parseInt(this.value, 10);
    els.advVal.textContent = state.adversaryPct + '%';
    assignAdversaries();
  });
  $('adv-slider').addEventListener('change', function () {
    log('Adversary stake set to ' + state.adversaryPct + '% — they withhold votes', 'warn');
    if (state.phase !== 'keygen') startSlot();
  });
  $('lat-slider').addEventListener('input', function () {
    state.latency = parseInt(this.value, 10);
    els.latVal.textContent = state.latency + ' ms';
  });

  function setStakeMode(mode) {
    state.stakeMode = mode;
    $('stake-equal').classList.toggle('active', mode === 'equal');
    $('stake-skewed').classList.toggle('active', mode === 'skewed');
    assignStakes();
    log('Stake distribution: ' + (mode === 'equal' ? 'equal (1% each)' : 'mainnet-like (skewed)'));
    if (state.phase !== 'keygen') startSlot();
  }
  $('stake-equal').addEventListener('click', function () { setStakeMode('equal'); });
  $('stake-skewed').addEventListener('click', function () { setStakeMode('skewed'); });

  // ---------------- boot ----------------
  resize();
  requestAnimationFrame(frame);
  generateKeys(function () {
    els.overlay.classList.add('hidden');
    state.phase = 'gap';
    log('100 XMSS keypairs generated in this tab — consensus starting');
    log('Mode: <b>Quantumglow</b> — real XMSS vote signatures');
    startSlot();
  });
})();
