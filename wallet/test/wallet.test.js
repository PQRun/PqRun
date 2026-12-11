/* PQRun Wallet headless tests — run: node test/wallet.test.js */
'use strict';
const assert = require('assert');
global.btoa = s => Buffer.from(s, 'binary').toString('base64');
global.atob = s => Buffer.from(s, 'base64').toString('binary');
require('../js/xmss.js');
require('../js/core.js');
const nacl = require('../js/vendor/nacl.min.js');
const C = globalThis.PQWalletCore, XMSS = globalThis.PQRunXMSS;

let passed = 0;
function ok(name, fn) { return Promise.resolve().then(fn).then(() => { passed++; console.log('ok -', name); }); }

(async () => {
  await ok('word list is exactly 256 unique words', () => {
    assert.strictEqual(C.WORDS.length, 256);
    assert.strictEqual(new Set(C.WORDS).size, 256);
  });
  await ok('phrase roundtrip', () => {
    const e = new Uint8Array([0, 1, 2, 50, 100, 150, 200, 255, 7, 8, 9, 10]);
    assert.deepStrictEqual(Array.from(C.phraseToEntropy(C.entropyToPhrase(e))), Array.from(e));
    assert.throws(() => C.phraseToEntropy('only three words'));
    assert.throws(() => C.phraseToEntropy('zzzz '.repeat(12)));
  });
  await ok('base58 vectors incl. system program', () => {
    assert.strictEqual(C.b58encode(new Uint8Array(32)), '11111111111111111111111111111111');
    assert.strictEqual(C.b58decode('11111111111111111111111111111111').length, 32);
    const k = nacl.sign.keyPair();
    assert.deepStrictEqual(Array.from(C.b58decode(C.b58encode(k.publicKey))), Array.from(k.publicKey));
  });
  await ok('key derivation deterministic, ed + xmss seeds differ', () => {
    const e = new Uint8Array(12).fill(7);
    const a = C.deriveSeeds(e, XMSS.sha256), b = C.deriveSeeds(e, XMSS.sha256);
    assert.deepStrictEqual(Array.from(a.ed25519Seed), Array.from(b.ed25519Seed));
    assert.notDeepStrictEqual(Array.from(a.ed25519Seed), Array.from(a.xmssSeed));
    const kp1 = nacl.sign.keyPair.fromSeed(a.ed25519Seed);
    const kp2 = nacl.sign.keyPair.fromSeed(b.ed25519Seed);
    assert.strictEqual(C.b58encode(kp1.publicKey), C.b58encode(kp2.publicKey));
  });
  await ok('PIN encrypt/decrypt roundtrip, wrong PIN fails', async () => {
    const secret = new TextEncoder().encode('{"entropy":"test"}');
    const blob = await C.encryptWithPin('1234', secret);
    const pt = await C.decryptWithPin('1234', blob);
    assert.strictEqual(new TextDecoder().decode(pt), '{"entropy":"test"}');
    await assert.rejects(() => C.decryptWithPin('9999', blob));
  });
  await ok('shield score math', () => {
    assert.strictEqual(C.shieldScore({ spendingSol: 2, vaultSol: 0, vaultReady: true, leavesRemaining: 64 }).score, 20);
    assert.strictEqual(C.shieldScore({ spendingSol: 1, vaultSol: 1, vaultReady: true, leavesRemaining: 64 }).score, 60);
    assert.strictEqual(C.shieldScore({ spendingSol: 0, vaultSol: 2, vaultReady: true, leavesRemaining: 64 }).score, 100);
    assert.strictEqual(C.shieldScore({ spendingSol: 0, vaultSol: 0, vaultReady: false, leavesRemaining: 0 }).score, 0);
    assert.strictEqual(C.shieldScore({ spendingSol: 0, vaultSol: 2, vaultReady: true, leavesRemaining: 64 }).label, 'Quantum-safe');
  });
  await ok('countdowns', () => {
    const cd = C.countdowns(Date.UTC(2026, 11, 11));
    assert.strictEqual(cd.assetDays, 110);
    assert.ok(cd.consensusDays > 380 && cd.consensusDays < 390);
    assert.strictEqual(C.countdowns(Date.UTC(2028, 0, 1)).assetDays, 0);
  });
  await ok('simulation vault flow with real XMSS + replay rejection', () => {
    const sim = C.createSimVault();
    C.simMoveToVault(sim, 1.5);
    assert.strictEqual(sim.spendingSol, 0.5);
    assert.strictEqual(sim.vaultSol, 1.5);
    assert.throws(() => C.simMoveToVault(sim, 99));
    // real XMSS sign/verify, vault params
    const seeds = C.deriveSeeds(new Uint8Array(12).fill(3), XMSS.sha256);
    const kp = XMSS.keygen(XMSS.createParams({ n: 20, w: 16, h: 6 }), seeds.xmssSeed);
    const pk = XMSS.publicKey(kp);
    const msg = C.concat([new TextEncoder().encode('PQRUN-WITHDRAW-V1'),
      new Uint8Array(32).fill(1), new Uint8Array(32).fill(2), C.u64le(40000000)]);
    const sig = XMSS.sign(kp, msg);
    assert.strictEqual(sig.length, 984);
    assert.strictEqual(XMSS.verify(pk, msg, sig), true);
    const tampered = Uint8Array.from(sig); tampered[10] ^= 1;
    assert.strictEqual(XMSS.verify(pk, msg, tampered), false);
    C.simWithdraw(sim, 0.4, 0);
    assert.strictEqual(sim.nextLeaf, 1);
    assert.strictEqual(sim.vaultSol, 1.1);
    // replay same leaf must be rejected, exactly like on-chain program
    assert.throws(() => C.simWithdraw(sim, 0.4, 0), /replay protection/);
    // state export/import keeps leaf index (no reuse after restore)
    const restored = XMSS.importState(XMSS.exportState(kp));
    const sig2 = XMSS.sign(restored, msg);
    assert.strictEqual(XMSS.verify(pk, msg, sig2), true);
    assert.notDeepStrictEqual(Array.from(sig2), Array.from(sig));
  });

  console.log('\n' + passed + ' wallet tests passed');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
