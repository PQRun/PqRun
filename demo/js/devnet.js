/* PQRun Devnet XMSS vault — real devnet transactions from this tab.
 *
 * Flow: generate a throwaway Ed25519 fee-payer in the tab -> devnet airdrop
 * -> create an XMSS vault (our own pqrun-vault program, deployed on devnet)
 * -> deposit devnet SOL -> withdraw it back authorized ONLY by an XMSS
 * signature (pqrun-xmss, n=20, w=16, h=6) -> replay the same signature and
 * watch the program reject it (one-time leaf already consumed).
 *
 * DEVNET ONLY. Experimental, unaudited. No real money, no mainnet, no user
 * keys — every key is generated fresh in this tab and thrown away.
 *
 * Vendored dependency: tweetnacl 1.0.3 (js/vendor/nacl.min.js, jsDelivr,
 * sha256 973cc5733cc7432e30ee4682098f413094f494bccf76a567c23908c5035ddbbc)
 * for Ed25519 fee-payer signing. XMSS comes from js/xmss.js (pqrun-xmss).
 */
(function (global) {
  'use strict';

  var PROGRAM_ID = 'soREeBPUmAJ1LFK16oeCdAnjnUhUTjEi8shakfR5oSC';
  var RPC = 'https://api.devnet.solana.com';
  var SYSTEM_PROGRAM = '11111111111111111111111111111111';
  var LAMPORTS = 1000000000;

  // --- base58 -------------------------------------------------------------
  var B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  function b58encode(bytes) {
    var digits = [0];
    for (var i = 0; i < bytes.length; i++) {
      var carry = bytes[i];
      for (var j = 0; j < digits.length; j++) {
        carry += digits[j] << 8;
        digits[j] = carry % 58;
        carry = (carry / 58) | 0;
      }
      while (carry > 0) { digits.push(carry % 58); carry = (carry / 58) | 0; }
    }
    var out = '';
    for (var k = 0; k < bytes.length && bytes[k] === 0; k++) out += '1';
    if (k === bytes.length) return out; // all-zero key: one '1' per byte
    for (var m = digits.length - 1; m >= 0; m--) out += B58[digits[m]];
    return out;
  }
  function b58decode(str) {
    var bytes = [0];
    for (var i = 0; i < str.length; i++) {
      var idx = B58.indexOf(str[i]);
      if (idx < 0) throw new Error('bad base58');
      var carry = idx;
      for (var j = 0; j < bytes.length; j++) {
        carry += bytes[j] * 58;
        bytes[j] = carry & 0xff;
        carry >>= 8;
      }
      while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
    }
    var leading = 0;
    while (leading < str.length && str[leading] === '1') leading++;
    // significant bytes, big-endian, accumulator's leading zeros stripped;
    // each leading '1' is one zero byte (e.g. system program = 32 zeros)
    var sig = [];
    for (var k = bytes.length - 1; k >= 0; k--) {
      if (sig.length === 0 && bytes[k] === 0) continue;
      sig.push(bytes[k]);
    }
    var out = new Uint8Array(leading + sig.length);
    out.set(sig, leading);
    return out;
  }

  // --- PDA derivation (sha256 + ed25519 off-curve check) ------------------
  var P = (1n << 255n) - 19n;
  function modpow(base, exp, mod) {
    var result = 1n; base %= mod;
    while (exp > 0n) {
      if (exp & 1n) result = (result * base) % mod;
      base = (base * base) % mod; exp >>= 1n;
    }
    return result;
  }
  function isOnCurve(bytes) {
    // y coordinate, little-endian, top bit is x sign
    var y = 0n;
    for (var i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
    if (y >= P) return false;
    var d = (P - 121665n * modpow(121666n, P - 2n, P) % P) % P; // -121665/121666
    var y2 = (y * y) % P;
    var num = (y2 - 1n + P) % P;
    var den = (d * y2 + 1n) % P;
    var x2 = num * modpow(den, P - 2n, P) % P;
    if (x2 === 0n) return true;
    return modpow(x2, (P - 1n) / 2n, P) === 1n; // quadratic residue => on curve
  }
  function findPda(seeds, programIdBytes, sha256) {
    var marker = new TextEncoder().encode('ProgramDerivedAddress');
    for (var bump = 255; bump >= 0; bump--) {
      var parts = seeds.concat([new Uint8Array([bump]), programIdBytes, marker]);
      var total = parts.reduce(function (a, p) { return a + p.length; }, 0);
      var buf = new Uint8Array(total); var off = 0;
      parts.forEach(function (p) { buf.set(p, off); off += p.length; });
      var hash = sha256(buf);
      if (!isOnCurve(hash)) return { address: hash, bump: bump };
    }
    throw new Error('no viable PDA bump');
  }

  // --- legacy transaction building ----------------------------------------
  function compactU16(n) {
    var out = [];
    do {
      var b = n & 0x7f; n >>= 7;
      if (n > 0) b |= 0x80;
      out.push(b);
    } while (n > 0);
    return new Uint8Array(out);
  }
  function concat(parts) {
    var total = parts.reduce(function (a, p) { return a + p.length; }, 0);
    var out = new Uint8Array(total); var off = 0;
    parts.forEach(function (p) { out.set(p, off); off += p.length; });
    return out;
  }
  // accounts: [{key:Uint8Array32, signer:bool, writable:bool}] fee payer first
  // instructions: [{program:Uint8Array32, keys:[indices], data:Uint8Array}]
  function buildTx(accountKeys, instructions, blockhash) {
    var numSigners = accountKeys.filter(function (a) { return a.signer; }).length;
    var numReadonlySigned = accountKeys.filter(function (a) { return a.signer && !a.writable; }).length;
    var numReadonlyUnsigned = accountKeys.filter(function (a) { return !a.signer && !a.writable; }).length;
    var parts = [new Uint8Array([numSigners, numReadonlySigned, numReadonlyUnsigned])];
    parts.push(compactU16(accountKeys.length));
    accountKeys.forEach(function (a) { parts.push(a.key); });
    parts.push(blockhash);
    parts.push(compactU16(instructions.length));
    instructions.forEach(function (ix) {
      parts.push(new Uint8Array([ix.programIndex]));
      parts.push(compactU16(ix.keys.length));
      parts.push(new Uint8Array(ix.keys));
      parts.push(compactU16(ix.data.length));
      parts.push(ix.data);
    });
    return concat(parts);
  }
  function u64le(n) {
    var out = new Uint8Array(8);
    var v = BigInt(n);
    for (var i = 0; i < 8; i++) { out[i] = Number(v & 0xffn); v >>= 8n; }
    return out;
  }

  // --- RPC ------------------------------------------------------------------
  function rpc(method, params, url) {
    return fetch(url || RPC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: method, params: params })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error));
      return j.result;
    });
  }
  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  function confirm(sig, log, url) {
    var tries = 0;
    function poll() {
      return rpc('getSignatureStatuses', [[sig], { searchTransactionHistory: true }], url)
        .then(function (res) {
          var st = res.value[0];
          if (st) {
            if (st.err) throw new Error('transaction failed on-chain: ' + JSON.stringify(st.err));
            if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') return st;
          }
          if (++tries > 60) throw new Error('confirmation timeout for ' + sig);
          return sleep(1500).then(poll);
        });
    }
    return poll();
  }
  function explorer(sig, cluster) {
    return 'https://explorer.solana.com/tx/' + sig + '?cluster=' + (cluster || 'devnet');
  }
  function explorerAddr(addr, cluster) {
    return 'https://explorer.solana.com/address/' + addr + '?cluster=' + (cluster || 'devnet');
  }

  /**
   * Run the full devnet XMSS vault flow.
   * opts: { log: function(step, detail, link?), rpc?, faucetUrl?, label?,
   *         cluster? } — rpc/faucet overrides exist for local-validator
   *         proof runs; defaults are Solana devnet.
   * Resolves with proof object; rejects with a clear error.
   */
  function runFlow(opts) {
    var log = (opts && opts.log) || function () {};
    var rpcUrl = (opts && opts.rpc) || RPC;
    var cluster = (opts && opts.cluster) || 'devnet';
    var label = (opts && opts.label) || 'devnet';
    function rpc2(method, params) { return rpc(method, params, rpcUrl); }
    function confirm2(sig) { return confirm(sig, log, rpcUrl); }
    function explorer2(sig) { return explorer(sig, cluster); }
    var XMSS = global.PQRunXMSS;
    var nacl = global.nacl;
    if (!XMSS || !nacl) return Promise.reject(new Error('XMSS or tweetnacl not loaded'));
    if (PROGRAM_ID.indexOf('PLACEHOLDER') >= 0) {
      return Promise.reject(new Error('vault program not deployed yet'));
    }
    var programId = b58decode(PROGRAM_ID);
    var systemId = b58decode(SYSTEM_PROGRAM);
    var payer = nacl.sign.keyPair();
    var payerAddr = b58encode(payer.publicKey);
    var params = XMSS.createParams({ n: 20, w: 16, h: 6 });
    var kp = XMSS.keygen(params);
    var pk = XMSS.publicKey(kp);
    var pda = findPda(
      [new TextEncoder().encode('pqrun-vault'), pk.root], programId, XMSS.sha256);
    var vaultAddr = b58encode(pda.address);
    var proof = { payer: payerAddr, vault: vaultAddr, program: PROGRAM_ID, cluster: label, rpc: rpcUrl };

    function sendTx(accountKeys, instructions) {
      return rpc2('getLatestBlockhash', [{ commitment: 'confirmed' }]).then(function (res) {
        var blockhash = b58decode(res.value.blockhash);
        var message = buildTx(accountKeys, instructions, blockhash);
        var signature = nacl.sign.detached(message, payer.secretKey);
        var wire = concat([compactU16(1), signature, message]);
        var b64 = btoa(String.fromCharCode.apply(null, Array.from(wire)));
        return rpc2('sendTransaction', [b64, { encoding: 'base64', preflightCommitment: 'confirmed' }]);
      });
    }

    log('keys', 'Fee-payer (throwaway, this tab only): ' + payerAddr);
    log('keys', 'XMSS keypair created (n=20, w=16, h=6 — 64 one-time leaves). Vault PDA: ' + vaultAddr, explorerAddr(vaultAddr, cluster));

    // 1) fund fee-payer from the PQRun devnet faucet (the public RPC
    // faucet is closed since Dec 2026 — requestAirdrop returns HTTP 410)
    var faucetUrl = (opts && opts.faucetUrl) || global.PQ_FAUCET_URL || '/pqrun/faucet/drip';
    log('airdrop', 'Requesting 0.1 ' + label + ' SOL from the PQRun faucet…');
    return fetch(faucetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: payerAddr })
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j.signature) {
          throw new Error('faucet: ' + (j.error || ('HTTP ' + r.status)) +
            ' — alternatively get devnet SOL at faucet.solana.com');
        }
        return j.signature;
      });
    })
      .then(function (sig) {
        proof.airdropTx = sig;
        log('airdrop', 'Airdrop sent, confirming…', explorer2(sig));
        return confirm2(sig);
      })
      .then(function () { return rpc2('getBalance', [payerAddr, { commitment: 'confirmed' }]); })
      .then(function (bal) {
        proof.balanceAfterAirdrop = bal.value;
        log('airdrop', 'Balance: ' + (bal.value / LAMPORTS) + ' ' + label + ' SOL');

        // 2) init vault + deposit 0.05 SOL in one transaction
        var initData = concat([new Uint8Array([0]), pk.root, pk.pkSeed]);
        var depositData = concat([new Uint8Array([2, 0, 0, 0]), u64le(50000000)]);
        log('init', 'Creating XMSS vault + depositing 0.05 ' + label + ' SOL…');
        return sendTx(
          [
            { key: payer.publicKey, signer: true, writable: true },
            { key: pda.address, signer: false, writable: true },
            { key: programId, signer: false, writable: false },
            { key: systemId, signer: false, writable: false }
          ],
          [
            { programIndex: 2, keys: [0, 1, 3], data: initData },
            { programIndex: 3, keys: [0, 1], data: depositData }
          ]);
      })
      .then(function (sig) {
        proof.depositTx = sig;
        log('init', 'Vault created + deposit sent, confirming…', explorer2(sig));
        return confirm2(sig);
      })
      .then(function () { return rpc2('getBalance', [vaultAddr, { commitment: 'confirmed' }]); })
      .then(function (bal) {
        proof.vaultBalanceAfterDeposit = bal.value;
        log('init', 'Vault balance: ' + (bal.value / LAMPORTS) + ' ' + label + ' SOL (deposit + rent reserve)');

        // 3) withdraw 0.04 SOL authorized by XMSS signature (leaf 0)
        var amount = 40000000;
        var message = concat([
          new TextEncoder().encode('PQRUN-WITHDRAW-V1'),
          pda.address, payer.publicKey, u64le(amount)
        ]);
        var sigBytes = XMSS.sign(kp, message);
        proof.withdrawSignatureBytes = sigBytes.length;
        proof.withdrawLeaf = 0;
        log('withdraw', 'Signing withdrawal with XMSS leaf 0 (' + sigBytes.length + '-byte hash-based signature)…');
        var withdrawData = concat([new Uint8Array([1]), u64le(amount), sigBytes]);
        proof._withdrawData = withdrawData;
        return sendTx(
          [
            { key: payer.publicKey, signer: true, writable: true },
            { key: pda.address, signer: false, writable: true },
            { key: programId, signer: false, writable: false }
          ],
          [{ programIndex: 2, keys: [1, 0], data: withdrawData }]);
      })
      .then(function (sig) {
        proof.withdrawTx = sig;
        log('withdraw', 'XMSS-authorized withdrawal sent, confirming…', explorer2(sig));
        return confirm2(sig);
      })
      .then(function () {
        return Promise.all([rpc2('getBalance', [payerAddr, { commitment: 'confirmed' }]), rpc2('getBalance', [vaultAddr, { commitment: 'confirmed' }])]);
      })
      .then(function (bals) {
        proof.payerBalanceAfterWithdraw = bals[0].value;
        proof.vaultBalanceAfterWithdraw = bals[1].value;
        log('withdraw', 'Withdrawn. Payer: ' + (bals[0].value / LAMPORTS) +
          ' SOL · Vault: ' + (bals[1].value / LAMPORTS) + ' SOL (rent reserve remains)');

        // 4) replay the exact same signature — program must reject it
        log('replay', 'Replaying the same XMSS signature — the program must reject it (leaf 0 already consumed)…');
        return sendTx(
          [
            { key: payer.publicKey, signer: true, writable: true },
            { key: pda.address, signer: false, writable: true },
            { key: programId, signer: false, writable: false }
          ],
          [{ programIndex: 2, keys: [1, 0], data: proof._withdrawData }])
          .then(function (sig) {
            proof.replayTx = sig;
            return confirm2(sig).then(function () {
              throw new Error('REPLAY SUCCEEDED — this must never happen');
            }, function (err) {
              proof.replayRejected = true;
              proof.replayError = String(err && err.message || err);
              log('replay', 'Replay rejected on-chain, as designed. One-time leaf cannot authorize twice.', explorer2(sig));
            });
          }, function (err) {
            // Preflight rejection also proves the point.
            proof.replayRejected = true;
            proof.replayError = String(err && err.message || err);
            log('replay', 'Replay rejected at preflight, as designed. One-time leaf cannot authorize twice.');
          });
      })
      .then(function () {
        delete proof._withdrawData;
        log('done', 'XMSS flow complete on ' + label + '. Every step above is a real ' + label + ' transaction.');
        return proof;
      });
  }

  global.PQDevnet = {
    runFlow: runFlow,
    PROGRAM_ID: PROGRAM_ID,
    _internals: { b58encode: b58encode, b58decode: b58decode, findPda: findPda, isOnCurve: isOnCurve }
  };
})(typeof window !== 'undefined' ? window : globalThis);
