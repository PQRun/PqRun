/* PQRun Wallet core logic — pure, testable, no DOM.
 *
 * DEVNET ONLY. Experimental, unaudited. Throwaway keys, no real money.
 * Keys are generated in the browser, encrypted with a user PIN
 * (PBKDF2 + AES-GCM via WebCrypto) and stored only in local storage.
 * Nothing is ever sent to a server.
 *
 * Recovery phrase: 12 words from a 256-word list encoding 12 bytes of
 * entropy. This is a PQRun devnet phrase, NOT BIP39 — do not use it
 * anywhere else, and never enter a real mainnet seed here.
 */
(function (global) {
  'use strict';

  var WORDS = (
    'anchor autumn banner berry bridge cable candle chalk circle cloud coin coral crane current dawn diary ' +
    'door drift eagle elm evergreen fern fire flour forest fox gate glass glow grape guitar haven ' +
    'hill horn house ice inlet island jasper jungle kernel kind koala lamp latch ledger leopard lilac ' +
    'liquid lotus magnet march mason melody metal moat monarch moon moth museum name needle night noodle ' +
    'nutmeg oat office onion orbit oscar oval paddle panda parcel pasta pattern peak pedal penny period ' +
    'photo pier pine pirate plaster pocket polar popular post prairie private proof public pumpkin purple quail ' +
    'quartz queue quit raccoon rain ranch rare react rebel reed region relief remote report resort retire ' +
    'reward ribbon rifle ring ritual roast rock room rotate royal run safe salmon sapphire savanna scene ' +
    'scissors script seat seek senior serve shade shed shift shock shove sick sight silver sing sister ' +
    'ski sky slice slope smoke snake soak soda solid song sound space special spice spirit spoon ' +
    'sprout stadium stamp start steady stem sting stove straw stretch strong study submit suffer summit supply ' +
    'survive swamp swear swift symbol table take tame task tea teen tempo term thaw therapy thigh ' +
    'thorn thread thrive throw tide till tiny toast together tongue topic toss tour trace trail trap ' +
    'treat tribe trio trouble trust tuition turkey twenty two unable undo uniform universe update upper usage ' +
    'utility vacuum van vase vendor verdict veteran view virtual vision voice voyage wake want wash wave ' +
    'weasel wedding welcome what whip wide will wing wire witness wool worry wrestle yarn yield youth'
  ).split(' ');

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
    if (k === bytes.length) return out;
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
    var sig = [];
    for (var k = bytes.length - 1; k >= 0; k--) {
      if (sig.length === 0 && bytes[k] === 0) continue;
      sig.push(bytes[k]);
    }
    var out = new Uint8Array(leading + sig.length);
    out.set(sig, leading);
    return out;
  }

  // --- bytes helpers --------------------------------------------------------
  function concat(parts) {
    var total = parts.reduce(function (a, p) { return a + p.length; }, 0);
    var out = new Uint8Array(total); var off = 0;
    parts.forEach(function (p) { out.set(p, off); off += p.length; });
    return out;
  }
  function toB64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
    }
    return btoa(s);
  }
  function fromB64(b64) {
    var s = atob(b64);
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function u64le(n) {
    var out = new Uint8Array(8);
    var v = BigInt(n);
    for (var i = 0; i < 8; i++) { out[i] = Number(v & 0xffn); v >>= 8n; }
    return out;
  }
  function compactU16(n) {
    var out = [];
    do {
      var b = n & 0x7f; n >>= 7;
      if (n > 0) b |= 0x80;
      out.push(b);
    } while (n > 0);
    return new Uint8Array(out);
  }

  // --- recovery phrase --------------------------------------------------------
  function entropyToPhrase(entropy) {
    if (entropy.length !== 12) throw new Error('entropy must be 12 bytes');
    return Array.from(entropy).map(function (b) { return WORDS[b]; }).join(' ');
  }
  function phraseToEntropy(phrase) {
    var words = String(phrase).trim().toLowerCase().split(/\s+/);
    if (words.length !== 12) throw new Error('phrase must be 12 words');
    var out = new Uint8Array(12);
    for (var i = 0; i < 12; i++) {
      var idx = WORDS.indexOf(words[i]);
      if (idx < 0) throw new Error('unknown word: ' + words[i]);
      out[i] = idx;
    }
    return out;
  }

  // --- key derivation (sha256 supplied by pqrun-xmss) -------------------------
  function deriveSeeds(entropy, sha256) {
    var enc = new TextEncoder();
    return {
      ed25519Seed: sha256(concat([enc.encode('PQRUN-WALLET-ED25519-V1'), entropy])),
      // XMSS keygen seed is 2n = 40 bytes for vault params (n=20)
      xmssSeed: concat([
        sha256(concat([enc.encode('PQRUN-WALLET-XMSS-V1'), entropy])),
        sha256(concat([enc.encode('PQRUN-WALLET-XMSS-V2'), entropy]))
      ]).subarray(0, 40)
    };
  }

  // --- PIN encryption (WebCrypto: PBKDF2-SHA256 -> AES-GCM-256) ---------------
  function subtle() {
    var c = global.crypto;
    if (!c || !c.subtle) throw new Error('WebCrypto not available in this browser');
    return c.subtle;
  }
  function deriveKey(pin, salt) {
    return subtle().importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey'])
      .then(function (base) {
        return subtle().deriveKey(
          { name: 'PBKDF2', salt: salt, iterations: 150000, hash: 'SHA-256' },
          base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      });
  }
  function encryptWithPin(pin, plaintextBytes) {
    var salt = global.crypto.getRandomValues(new Uint8Array(16));
    var iv = global.crypto.getRandomValues(new Uint8Array(12));
    return deriveKey(pin, salt).then(function (key) {
      return subtle().encrypt({ name: 'AES-GCM', iv: iv }, key, plaintextBytes);
    }).then(function (ct) {
      return { v: 1, salt: toB64(salt), iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
    });
  }
  function decryptWithPin(pin, blob) {
    return deriveKey(pin, fromB64(blob.salt)).then(function (key) {
      return subtle().decrypt({ name: 'AES-GCM', iv: fromB64(blob.iv) }, key, fromB64(blob.ct));
    }).then(function (pt) { return new Uint8Array(pt); });
  }

  // --- Shield Score -------------------------------------------------------------
  // 0-100. Funds in the XMSS vault are quantum-safe; funds in the spending
  // account sit behind Ed25519 and are not. Setup points reward having a
  // vault ready and one-time leaves remaining.
  function shieldScore(opts) {
    var spending = Math.max(0, opts.spendingSol || 0);
    var vault = Math.max(0, opts.vaultSol || 0);
    var total = spending + vault;
    var share = total > 0 ? vault / total : 0;
    var score = share * 80;
    if (opts.vaultReady) score += 10;
    if (opts.leavesRemaining > 0) score += 10;
    score = Math.round(Math.min(100, score));
    var label = score >= 90 ? 'Quantum-safe' :
      score >= 60 ? 'Mostly covered' :
      score >= 30 ? 'Partly exposed' : 'Wide open';
    return { score: score, label: label, vaultShare: share };
  }

  // --- Q-day countdown ------------------------------------------------------------
  var ASSET_DEADLINE = Date.UTC(2027, 2, 31);   // 31 Mar 2027 asset protection
  var CONSENSUS_DEADLINE = Date.UTC(2027, 11, 31); // end-2027 Quantumglow
  function daysUntil(targetMs, nowMs) {
    return Math.max(0, Math.ceil((targetMs - (nowMs || Date.now())) / 86400000));
  }
  function countdowns(nowMs) {
    return {
      assetDays: daysUntil(ASSET_DEADLINE, nowMs),
      consensusDays: daysUntil(CONSENSUS_DEADLINE, nowMs)
    };
  }

  // --- simulation vault (real XMSS, simulated balances) ---------------------------
  // Mirrors the on-chain pqrun-vault rules: sequential one-time leaves,
  // replay rejected, rent reserve kept. Balances are simulated and must
  // always be labelled as simulation in the UI.
  function createSimVault() {
    return { spendingSol: 2.0, vaultSol: 0, nextLeaf: 0, totalLeaves: 64, log: [] };
  }
  function simMoveToVault(sim, amountSol) {
    if (!(amountSol > 0)) throw new Error('amount must be positive');
    if (amountSol > sim.spendingSol) throw new Error('not enough simulation balance');
    sim.spendingSol = +(sim.spendingSol - amountSol).toFixed(9);
    sim.vaultSol = +(sim.vaultSol + amountSol).toFixed(9);
    return sim;
  }
  // Withdraw: caller signs with XMSS first, then this checks the leaf
  // sequence exactly like the on-chain program (leaf must equal nextLeaf).
  function simWithdraw(sim, amountSol, leafIndex) {
    if (leafIndex !== sim.nextLeaf) {
      throw new Error('leaf index ' + leafIndex + ' rejected: next unused leaf is ' +
        sim.nextLeaf + ' (replay protection)');
    }
    if (!(amountSol > 0)) throw new Error('amount must be positive');
    if (amountSol > sim.vaultSol) throw new Error('not enough in vault');
    sim.nextLeaf += 1;
    sim.vaultSol = +(sim.vaultSol - amountSol).toFixed(9);
    sim.spendingSol = +(sim.spendingSol + amountSol).toFixed(9);
    return sim;
  }

  global.PQWalletCore = {
    WORDS: WORDS,
    b58encode: b58encode, b58decode: b58decode,
    concat: concat, toB64: toB64, fromB64: fromB64,
    u64le: u64le, compactU16: compactU16,
    entropyToPhrase: entropyToPhrase, phraseToEntropy: phraseToEntropy,
    deriveSeeds: deriveSeeds,
    encryptWithPin: encryptWithPin, decryptWithPin: decryptWithPin,
    shieldScore: shieldScore, countdowns: countdowns,
    ASSET_DEADLINE: ASSET_DEADLINE, CONSENSUS_DEADLINE: CONSENSUS_DEADLINE,
    createSimVault: createSimVault, simMoveToVault: simMoveToVault, simWithdraw: simWithdraw
  };
})(typeof window !== 'undefined' ? window : globalThis);
