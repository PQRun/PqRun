/* PQRun Wallet app — devnet only, experimental, unaudited.
 * Spending pocket: real Solana devnet (Ed25519).
 * Quantum Vault: XMSS. Until our vault program is deployed on devnet
 * (funding pending), vault balances run in a clearly-labelled simulation
 * with REAL XMSS signing/verification. The moment the program account
 * exists on devnet, vault actions switch to real transactions.
 */
(function () {
  'use strict';
  var C = window.PQWalletCore, XMSS = window.PQRunXMSS, nacl = window.nacl;
  var RPC = 'https://api.devnet.solana.com';
  var PROGRAM_ID = 'soREeBPUmAJ1LFK16oeCdAnjnUhUTjEi8shakfR5oSC';
  var SYSTEM_PROGRAM = '11111111111111111111111111111111';
  var LAMPORTS = 1000000000;
  var STORE_KEY = 'pqrun-wallet-v1';
  var XMSS_PARAMS = { n: 20, w: 16, h: 6 }; // 64 one-time leaves, 984-byte sig

  var S = {
    pin: null, entropy: null, ed: null, address: null,
    xmss: null, xmssPk: null, vaultAddr: null,
    sim: C.createSimVault(), activity: [], addressBook: [],
    devnetSol: 0, programLive: false, mode: 'sim'
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fmt(n) { return (Math.round(n * 10000) / 10000).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.00'); }
  function shortAddr(a) { return a.slice(0, 6) + '…' + a.slice(-6); }
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 3400);
  }

  // ---------------- RPC ----------------
  function rpc(method, params) {
    return fetch(RPC, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: method, params: params })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error));
      return j.result;
    });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function confirmTx(sig) {
    var tries = 0;
    function poll() {
      return rpc('getSignatureStatuses', [[sig], { searchTransactionHistory: true }])
        .then(function (res) {
          var st = res.value[0];
          if (st) {
            if (st.err) throw new Error('transaction failed on-chain: ' + JSON.stringify(st.err));
            if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') return st;
          }
          if (++tries > 60) throw new Error('confirmation timeout');
          return sleep(1500).then(poll);
        });
    }
    return poll();
  }
  function buildMessage(accountKeys, instructions, blockhash) {
    var numSigners = accountKeys.filter(function (a) { return a.signer; }).length;
    var roSigned = accountKeys.filter(function (a) { return a.signer && !a.writable; }).length;
    var roUnsigned = accountKeys.filter(function (a) { return !a.signer && !a.writable; }).length;
    var parts = [new Uint8Array([numSigners, roSigned, roUnsigned]),
      C.compactU16(accountKeys.length)];
    accountKeys.forEach(function (a) { parts.push(a.key); });
    parts.push(blockhash); parts.push(C.compactU16(instructions.length));
    instructions.forEach(function (ix) {
      parts.push(new Uint8Array([ix.programIndex]));
      parts.push(C.compactU16(ix.keys.length));
      parts.push(new Uint8Array(ix.keys));
      parts.push(C.compactU16(ix.data.length));
      parts.push(ix.data);
    });
    return C.concat(parts);
  }
  function sendTx(accountKeys, instructions) {
    return rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]).then(function (res) {
      var msg = buildMessage(accountKeys, instructions, C.b58decode(res.value.blockhash));
      var sig = nacl.sign.detached(msg, S.ed.secretKey);
      var wire = C.concat([C.compactU16(1), sig, msg]);
      return rpc('sendTransaction', [C.toB64(wire),
        { encoding: 'base64', preflightCommitment: 'confirmed' }]);
    });
  }
  // PDA (same derivation as demo/js/devnet.js, verified against solana CLI)
  var P = (1n << 255n) - 19n;
  function modpow(b, e, m) { var r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; }
  function isOnCurve(bytes) {
    var y = 0n;
    for (var i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
    if (y >= P) return false;
    var d = (P - 121665n * modpow(121666n, P - 2n, P) % P) % P;
    var y2 = y * y % P;
    var x2 = (y2 - 1n + P) % P * modpow((d * y2 + 1n) % P, P - 2n, P) % P;
    if (x2 === 0n) return true;
    return modpow(x2, (P - 1n) / 2n, P) === 1n;
  }
  function findPda(seeds, programIdBytes) {
    var marker = new TextEncoder().encode('ProgramDerivedAddress');
    for (var bump = 255; bump >= 0; bump--) {
      var hash = XMSS.sha256(C.concat(seeds.concat(
        [new Uint8Array([bump]), programIdBytes, marker])));
      if (!isOnCurve(hash)) return hash;
    }
    throw new Error('no viable PDA bump');
  }

  // ---------------- persistence ----------------
  function persist() {
    if (!S.pin || !S.entropy) return Promise.resolve();
    var payload = JSON.stringify({
      entropy: C.toB64(S.entropy),
      xmssState: C.toB64(XMSS.exportState(S.xmss)),
      sim: S.sim, activity: S.activity.slice(0, 60), addressBook: S.addressBook
    });
    return C.encryptWithPin(S.pin, new TextEncoder().encode(payload)).then(function (blob) {
      localStorage.setItem(STORE_KEY, JSON.stringify(blob));
    });
  }
  function hasWallet() { return !!localStorage.getItem(STORE_KEY); }

  function initKeys(entropy, saved) {
    var seeds = C.deriveSeeds(entropy, XMSS.sha256);
    S.entropy = entropy;
    S.ed = nacl.sign.keyPair.fromSeed(seeds.ed25519Seed);
    S.address = C.b58encode(S.ed.publicKey);
    var params = XMSS.createParams(XMSS_PARAMS);
    if (saved && saved.xmssState) {
      S.xmss = XMSS.importState(C.fromB64(saved.xmssState));
    } else {
      S.xmss = XMSS.keygen(params, seeds.xmssSeed);
    }
    S.xmssPk = XMSS.publicKey(S.xmss);
    S.vaultAddr = C.b58encode(findPda(
      [new TextEncoder().encode('pqrun-vault'), S.xmssPk.root], C.b58decode(PROGRAM_ID)));
    if (saved) {
      S.sim = saved.sim || C.createSimVault();
      S.activity = saved.activity || [];
      S.addressBook = saved.addressBook || [];
    }
  }

  // ---------------- rendering ----------------
  function leavesRemaining() { return S.sim.totalLeaves - S.sim.nextLeaf; }
  function render() {
    var vaultSol = S.mode === 'live' ? (S.vaultDevnetSol || 0) : S.sim.vaultSol;
    var spendingSol = S.mode === 'live' ? S.devnetSol : S.sim.spendingSol;
    $('bal-total').textContent = fmt(spendingSol + vaultSol);
    $('bal-spending').textContent = fmt(spendingSol);
    $('bal-vault').textContent = fmt(vaultSol);
    $('addr-short').textContent = shortAddr(S.address);
    $('vault-leaves').textContent = leavesRemaining() + ' of ' + S.sim.totalLeaves +
      ' one-time leaves left.';
    var sh = C.shieldScore({
      spendingSol: spendingSol, vaultSol: vaultSol,
      vaultReady: true, leavesRemaining: leavesRemaining()
    });
    $('shield-score').textContent = sh.score;
    $('shield-label').textContent = sh.label;
    var ring = $('ring-fg');
    ring.style.strokeDashoffset = (326.7 * (1 - sh.score / 100)).toFixed(1);
    ring.style.stroke = sh.score >= 60 ? 'var(--accent)' :
      sh.score >= 30 ? 'var(--amber)' : 'var(--red)';
    $('shield-why').textContent = sh.vaultShare >= 0.99
      ? 'Nearly everything sits behind XMSS. A quantum computer gets nothing here.'
      : Math.round(sh.vaultShare * 100) + '% of your money is quantum-safe. ' +
        'Move savings into the vault to raise the score.';
    var cd = C.countdowns();
    $('cd-asset').textContent = cd.assetDays;
    $('cd-consensus').textContent = cd.consensusDays;
    var vs = $('vault-state');
    if (S.mode === 'live') {
      vs.className = 'vault-state live';
      vs.textContent = 'Vault program is live on devnet. Vault actions are real devnet transactions.';
    } else {
      vs.className = 'vault-state';
      vs.innerHTML = '<strong>Simulation mode.</strong> Our vault program passed its ' +
        'local-validator proof (deposit, XMSS withdraw, replay rejected) and is ' +
        'waiting on devnet funding to deploy. Vault balances here are simulated; ' +
        'XMSS signing and verification are real.';
    }
    var ul = $('activity');
    if (!S.activity.length) { ul.innerHTML = '<li class="muted">Nothing yet.</li>'; }
    else {
      ul.innerHTML = S.activity.slice(0, 12).map(function (a) {
        return '<li><span>' + esc(a.title) +
          (a.link ? ' <a href="' + esc(a.link) + '" target="_blank" rel="noopener">explorer</a>' : '') +
          '</span><span class="amt">' + esc(a.amount || '') + '</span>' +
          '<span class="when">' + esc(a.when) + '</span></li>';
      }).join('');
    }
  }
  function addActivity(title, amount, link) {
    S.activity.unshift({
      title: title, amount: amount || '', link: link || '',
      when: new Date().toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    });
    render(); persist();
  }
  function refreshChain() {
    return Promise.all([
      rpc('getBalance', [S.address, { commitment: 'confirmed' }]).catch(function () { return null; }),
      rpc('getAccountInfo', [PROGRAM_ID, { commitment: 'confirmed' }]).catch(function () { return null; }),
      rpc('getBalance', [S.vaultAddr, { commitment: 'confirmed' }]).catch(function () { return null; })
    ]).then(function (res) {
      if (res[0]) S.devnetSol = res[0].value / LAMPORTS;
      S.programLive = !!(res[1] && res[1].value && res[1].value.executable);
      S.mode = S.programLive ? 'live' : 'sim';
      if (res[2]) S.vaultDevnetSol = res[2].value / LAMPORTS;
      render();
    });
  }

  // ---------------- sheets ----------------
  function openSheet(html) {
    $('sheet-body').innerHTML = html;
    $('sheet-backdrop').classList.remove('hidden');
  }
  function closeSheet() { $('sheet-backdrop').classList.add('hidden'); }
  $('sheet-close').addEventListener('click', closeSheet);
  $('sheet-backdrop').addEventListener('click', function (e) {
    if (e.target === this) closeSheet();
  });

  function amountSheet(title, note, maxSol, cta, onConfirm) {
    openSheet('<h2>' + esc(title) + '</h2><p class="muted">' + note + '</p>' +
      '<div class="amount-row"><input id="amt" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00"><span>SOL</span></div>' +
      '<div class="chips">' +
      [0.1, 0.5, 1].map(function (v) { return '<button class="chip" data-amt="' + v + '">' + v + '</button>'; }).join('') +
      '<button class="chip" data-amt="max">Max ' + fmt(maxSol) + '</button></div>' +
      '<div id="sheet-extra"></div>' +
      '<p id="sheet-error" class="error hidden"></p>' +
      '<button id="sheet-cta" class="btn primary big">' + esc(cta) + '</button>');
    document.querySelectorAll('.chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        $('amt').value = chip.dataset.amt === 'max' ? maxSol : chip.dataset.amt;
      });
    });
    $('sheet-cta').addEventListener('click', function () {
      var amt = parseFloat($('amt').value);
      var err = $('sheet-error');
      if (!(amt > 0) || amt > maxSol) {
        err.textContent = 'Enter an amount up to ' + fmt(maxSol) + ' SOL.';
        err.classList.remove('hidden'); return;
      }
      err.classList.add('hidden');
      onConfirm(amt);
    });
    return $('sheet-extra');
  }
  function sheetError(msg) {
    var err = $('sheet-error');
    if (err) { err.textContent = msg; err.classList.remove('hidden'); }
    else toast(msg);
  }

  // live crypto panel (STARKraft-style: stages, hashes, ms)
  function cryptoPanel() {
    var extra = $('sheet-extra');
    extra.innerHTML = '<div class="crypto-live" id="crypto-live"></div>';
    var box = $('crypto-live');
    return {
      line: function (html) { box.innerHTML += html + '<br>'; },
      count: function (label, target, ms) {
        var start = performance.now();
        return new Promise(function (resolve) {
          var row = document.createElement('div');
          box.appendChild(row);
          (function tick() {
            var t = Math.min(1, (performance.now() - start) / ms);
            var n = Math.round(target * (1 - Math.pow(1 - t, 3)));
            row.innerHTML = label + ' <span class="ok">' + n.toLocaleString() + '</span>';
            if (t < 1) requestAnimationFrame(tick); else resolve();
          })();
        });
      }
    };
  }

  // ---------------- vault actions ----------------
  function xmssWithdrawMessage(amountLamports, destPubkey) {
    return C.concat([new TextEncoder().encode('PQRUN-WITHDRAW-V1'),
      C.b58decode(S.vaultAddr), destPubkey, C.u64le(amountLamports)]);
  }

  function moveToVault() {
    if (S.mode === 'live') return moveToVaultLive();
    amountSheet('Move to Vault',
      'Simulation balance moves into the Quantum Vault. On devnet this will ' +
      'be a real deposit into your XMSS vault account.',
      S.sim.spendingSol, 'Move to Vault', function (amt) {
        C.simMoveToVault(S.sim, amt);
        addActivity('Moved to Quantum Vault (simulation)', fmt(amt) + ' SOL');
        closeSheet(); toast('Moved to vault. Shield Score updated.');
      });
  }
  function moveToVaultLive() {
    amountSheet('Move to Vault',
      'Real devnet deposit into your XMSS vault. First deposit also creates the vault.',
      S.devnetSol, 'Move to Vault', function (amt) {
        var lamports = Math.round(amt * LAMPORTS);
        var programId = C.b58decode(PROGRAM_ID), systemId = C.b58decode(SYSTEM_PROGRAM);
        var vaultKey = C.b58decode(S.vaultAddr);
        var initData = C.concat([new Uint8Array([0]), S.xmssPk.root, S.xmssPk.pkSeed]);
        var depositData = C.concat([new Uint8Array([2, 0, 0, 0]), C.u64le(lamports)]);
        $('sheet-cta').disabled = true;
        sendTx([
          { key: S.ed.publicKey, signer: true, writable: true },
          { key: vaultKey, signer: false, writable: true },
          { key: programId, signer: false, writable: false },
          { key: systemId, signer: false, writable: false }
        ], [
          { programIndex: 2, keys: [0, 1, 3], data: initData },
          { programIndex: 3, keys: [0, 1], data: depositData }
        ]).then(confirmTx).then(function () {
          return refreshChain();
        }).then(function () {
          addActivity('Deposited to Quantum Vault (devnet)', fmt(amt) + ' SOL');
          closeSheet(); toast('Vault deposit confirmed on devnet.');
        }).catch(function (e) { $('sheet-cta').disabled = false; sheetError(String(e.message || e)); });
      });
  }

  function withdrawFromVault() {
    var maxSol = S.mode === 'live' ? (S.vaultDevnetSol || 0) : S.sim.vaultSol;
    if (maxSol <= 0) { toast('Vault is empty. Move some SOL in first.'); return; }
    if (leavesRemaining() <= 0) { toast('All one-time leaves used. Create a fresh vault.'); return; }
    amountSheet('Withdraw from Vault',
      'This needs an XMSS signature — leaf ' + S.sim.nextLeaf + ' of ' + S.sim.totalLeaves +
      '. Each leaf signs exactly once; replay is rejected.',
      maxSol, 'Sign with XMSS and withdraw', function (amt) {
        var lamports = Math.round(amt * LAMPORTS);
        var panel = cryptoPanel();
        $('sheet-cta').disabled = true;
        var leaf = S.sim.nextLeaf;
        var msg = xmssWithdrawMessage(lamports, S.ed.publicKey);
        panel.line('<span class="dim">stage 1/3</span> building WOTS+ hash chains…');
        // let the panel paint before the synchronous signing work
        setTimeout(function () {
          var t0 = performance.now();
          var sig = XMSS.sign(S.xmss, msg);
          var signMs = performance.now() - t0;
          var t1 = performance.now();
          var ok = XMSS.verify(S.xmssPk, msg, sig);
          var verifyMs = performance.now() - t1;
          // hash estimate: chains advanced on sign + verify, n=20 w=16
          var estHashes = Math.round(sig.length / 20 * 7.5 * 2);
          panel.count('<span class="dim">stage 2/3</span> SHA-256 hashes (est.)', estHashes, 650)
            .then(function () {
              panel.line('<span class="dim">stage 3/3</span> signature <span class="ok">' +
                sig.length + ' bytes</span> · leaf ' + leaf +
                ' · sign ' + signMs.toFixed(1) + ' ms · verify ' + verifyMs.toFixed(1) + ' ms');
              if (!ok) throw new Error('XMSS verification failed');
              panel.line('<span class="ok">verified.</span> Hash-based — no elliptic curve to break.');
              if (S.mode === 'live') return withdrawLive(amt, lamports, sig, panel);
              C.simWithdraw(S.sim, amt, leaf);
              return persist().then(function () {
                addActivity('Withdrew from vault, XMSS leaf ' + leaf + ' (simulation)', fmt(amt) + ' SOL');
                panel.line('<span class="warn">simulation balance updated.</span> ' +
                  'On devnet this same signature moves real test SOL.');
                setTimeout(function () { closeSheet(); toast('Withdrawn with XMSS leaf ' + leaf + '.'); }, 900);
              });
            }).catch(function (e) {
              $('sheet-cta').disabled = false;
              panel.line('<span class="bad">' + esc(String(e.message || e)) + '</span>');
            });
        }, 60);
      });
  }
  function withdrawLive(amt, lamports, sig, panel) {
    var programId = C.b58decode(PROGRAM_ID);
    var data = C.concat([new Uint8Array([1]), C.u64le(lamports), sig]);
    panel.line('sending devnet transaction…');
    return sendTx([
      { key: S.ed.publicKey, signer: true, writable: true },
      { key: C.b58decode(S.vaultAddr), signer: false, writable: true },
      { key: programId, signer: false, writable: false }
    ], [{ programIndex: 2, keys: [1, 0], data: data }])
      .then(function (txSig) {
        panel.line('confirming… <a href="https://explorer.solana.com/tx/' + txSig +
          '?cluster=devnet" target="_blank" rel="noopener">explorer</a>');
        return confirmTx(txSig).then(function () { return txSig; });
      })
      .then(function (txSig) {
        S.sim.nextLeaf += 1; // mirror on-chain leaf consumption locally
        return persist().then(refreshChain).then(function () {
          addActivity('Withdrew from vault, XMSS leaf ' + (S.sim.nextLeaf - 1) + ' (devnet)',
            fmt(amt) + ' SOL', 'https://explorer.solana.com/tx/' + txSig + '?cluster=devnet');
          closeSheet(); toast('XMSS withdrawal confirmed on devnet.');
        });
      });
  }

  // ---------------- send / receive ----------------
  function sendSol() {
    openSheet('<h2>Send devnet SOL</h2><p class="muted">From your spending pocket. ' +
      'Balance ' + fmt(S.devnetSol) + ' SOL. Need test SOL? Get it at ' +
      '<a href="https://faucet.solana.com" target="_blank" rel="noopener">faucet.solana.com</a> (devnet).</p>' +
      '<label class="field">To address<input id="send-to" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Solana address"></label>' +
      (S.addressBook.length ? '<div class="chips">' + S.addressBook.map(function (a) {
        return '<button class="chip" data-addr="' + esc(a.address) + '">' + esc(a.name) + '</button>';
      }).join('') + '</div>' : '') +
      '<div class="amount-row"><input id="amt" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00"><span>SOL</span></div>' +
      '<p id="sheet-error" class="error hidden"></p>' +
      '<button id="sheet-cta" class="btn primary big">Send</button>');
    document.querySelectorAll('[data-addr]').forEach(function (chip) {
      chip.addEventListener('click', function () { $('send-to').value = chip.dataset.addr; });
    });
    $('sheet-cta').addEventListener('click', function () {
      var to = $('send-to').value.trim();
      var amt = parseFloat($('amt').value);
      var dest;
      try { dest = C.b58decode(to); if (dest.length !== 32) throw new Error('bad'); }
      catch (e) { sheetError('That does not look like a Solana address.'); return; }
      if (!(amt > 0) || amt > S.devnetSol) {
        sheetError('Enter an amount up to ' + fmt(S.devnetSol) + ' SOL.'); return;
      }
      $('sheet-cta').disabled = true;
      var data = C.concat([new Uint8Array([2, 0, 0, 0]), C.u64le(Math.round(amt * LAMPORTS))]);
      sendTx([
        { key: S.ed.publicKey, signer: true, writable: true },
        { key: dest, signer: false, writable: true },
        { key: C.b58decode(SYSTEM_PROGRAM), signer: false, writable: false }
      ], [{ programIndex: 2, keys: [0, 1], data: data }])
        .then(function (sig) { return confirmTx(sig).then(function () { return sig; }); })
        .then(function (sig) {
          if (!S.addressBook.some(function (a) { return a.address === to; })) {
            S.addressBook.push({ name: shortAddr(to), address: to });
          }
          return refreshChain().then(function () {
            addActivity('Sent to ' + shortAddr(to) + ' (devnet)', fmt(amt) + ' SOL',
              'https://explorer.solana.com/tx/' + sig + '?cluster=devnet');
            closeSheet(); toast('Sent and confirmed on devnet.');
          });
        })
        .catch(function (e) { $('sheet-cta').disabled = false; sheetError(String(e.message || e)); });
    });
  }
  function receiveSol() {
    var hash = XMSS.sha256(new TextEncoder().encode(S.address));
    var cells = '';
    for (var i = 0; i < 81; i++) {
      var on = (hash[i % 32] >> (i % 8)) & 1;
      cells += '<i class="' + (on ? 'on' : '') + '"></i>';
    }
    openSheet('<h2>Receive devnet SOL</h2><p class="muted">Share this address. ' +
      'The pattern is a visual fingerprint of your address, not a scannable QR.</p>' +
      '<div class="fingerprint">' + cells + '</div>' +
      '<div class="addr-full">' + esc(S.address) + '</div>' +
      '<p class="fineprint">Vault address (XMSS): ' + esc(S.vaultAddr) + '</p>' +
      '<button id="copy-addr" class="btn primary big" style="margin-top:16px">Copy address</button>');
    $('copy-addr').addEventListener('click', function () {
      navigator.clipboard.writeText(S.address).then(function () { toast('Address copied.'); });
    });
  }

  // ---------------- onboarding ----------------
  var pendingEntropy = null, pendingMode = null;
  function showOnboard() {
    $('screen-onboard').classList.remove('hidden');
    $('screen-home').classList.add('hidden');
    $('btn-create').classList.toggle('hidden', hasWallet());
    $('btn-import').classList.toggle('hidden', hasWallet());
    $('btn-unlock').classList.toggle('hidden', !hasWallet());
    $('form-phrase').classList.add('hidden');
    $('form-unlock').classList.add('hidden');
    $('onboard-actions').classList.remove('hidden');
  }
  function showHome() {
    $('screen-onboard').classList.add('hidden');
    $('screen-home').classList.remove('hidden');
    render();
    refreshChain();
  }
  function phraseForm(mode) {
    pendingMode = mode;
    $('onboard-actions').classList.add('hidden');
    $('form-phrase').classList.remove('hidden');
    $('phrase-error').classList.add('hidden');
    $('pin-input').value = '';
    if (mode === 'create') {
      pendingEntropy = crypto.getRandomValues(new Uint8Array(12));
      var words = C.entropyToPhrase(pendingEntropy).split(' ');
      $('phrase-title').textContent = 'Your recovery phrase';
      $('phrase-note').textContent = 'Write these 12 words down in order. Anyone with them can open this wallet. Shown once. Devnet only — never use a real mainnet seed here.';
      $('phrase-grid').innerHTML = words.map(function (w, i) {
        return '<div><span>' + (i + 1) + '</span>' + esc(w) + '</div>';
      }).join('');
      $('phrase-grid').classList.remove('hidden');
      $('phrase-input').classList.add('hidden');
      $('phrase-submit').textContent = 'I saved it — create wallet';
    } else {
      $('phrase-title').textContent = 'Import recovery phrase';
      $('phrase-note').textContent = 'Enter your 12-word PQRun devnet phrase. Never enter a real mainnet seed.';
      $('phrase-grid').classList.add('hidden');
      $('phrase-input').classList.remove('hidden');
      $('phrase-input').value = '';
      $('phrase-submit').textContent = 'Import wallet';
    }
  }
  $('btn-create').addEventListener('click', function () { phraseForm('create'); });
  $('btn-import').addEventListener('click', function () { phraseForm('import'); });
  $('phrase-back').addEventListener('click', showOnboard);
  $('form-phrase').addEventListener('submit', function (e) {
    e.preventDefault();
    var pin = $('pin-input').value.trim();
    var err = $('phrase-error');
    function fail(m) { err.textContent = m; err.classList.remove('hidden'); }
    if (!/^\d{4,8}$/.test(pin)) { fail('PIN must be 4–8 digits.'); return; }
    var entropy;
    try {
      entropy = pendingMode === 'create' ? pendingEntropy
        : C.phraseToEntropy($('phrase-input').value);
    } catch (ex) { fail(String(ex.message || ex)); return; }
    S.pin = pin;
    initKeys(entropy, null);
    persist().then(function () {
      addActivity('Wallet ' + (pendingMode === 'create' ? 'created' : 'imported') + ' (devnet)', '');
      showHome();
      toast('Wallet ready. Simulation vault has 2.00 SOL to try.');
    }).catch(function (ex) { fail(String(ex.message || ex)); });
  });
  $('btn-unlock').addEventListener('click', function () {
    $('onboard-actions').classList.add('hidden');
    $('form-unlock').classList.remove('hidden');
    $('unlock-pin').focus();
  });
  $('form-unlock').addEventListener('submit', function (e) {
    e.preventDefault();
    var pin = $('unlock-pin').value.trim();
    var err = $('unlock-error');
    var blob;
    try { blob = JSON.parse(localStorage.getItem(STORE_KEY)); }
    catch (ex) { err.textContent = 'Saved wallet is unreadable.'; err.classList.remove('hidden'); return; }
    C.decryptWithPin(pin, blob).then(function (pt) {
      var saved = JSON.parse(new TextDecoder().decode(pt));
      S.pin = pin;
      initKeys(C.fromB64(saved.entropy), saved);
      showHome();
    }).catch(function () {
      err.textContent = 'Wrong PIN. Try again.';
      err.classList.remove('hidden');
    });
  });
  $('unlock-reset').addEventListener('click', function () {
    if (confirm('Start over? The saved wallet on this device will be erased. ' +
      'Without the recovery phrase it cannot be restored.')) {
      localStorage.removeItem(STORE_KEY);
      showOnboard();
    }
  });

  // ---------------- home actions ----------------
  $('act-send').addEventListener('click', sendSol);
  $('act-receive').addEventListener('click', receiveSol);
  $('act-refresh').addEventListener('click', function () {
    refreshChain().then(function () { toast('Balances refreshed from devnet.'); });
  });
  $('act-to-vault').addEventListener('click', moveToVault);
  $('act-from-vault').addEventListener('click', withdrawFromVault);
  $('addr-chip').addEventListener('click', function () {
    navigator.clipboard.writeText(S.address).then(function () { toast('Address copied.'); });
  });
  $('btn-lock').addEventListener('click', function () {
    S.pin = null; S.entropy = null; S.ed = null; S.xmss = null;
    showOnboard();
  });

  showOnboard();
})();
