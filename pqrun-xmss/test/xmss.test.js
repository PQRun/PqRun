// pqrun-xmss test suite — plain Node, no framework. Run: node test/xmss.test.js
import {
  PARAMS, createParams, keygen, publicKey, sign, verify,
  serializePublicKey, deserializePublicKey, exportState, importState,
  signatureSize, publicKeySize, sha256
} from '../index.js';

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}
function throws(name, fn) {
  try { fn(); check(name, false); } catch { check(name, true); }
}
const enc = new TextEncoder();

// SHA-256 known vector: sha256("abc")
{
  const h = Buffer.from(sha256(enc.encode('abc'))).toString('hex');
  check('sha256("abc") known vector',
    h === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
}

for (const [label, params] of [['demo', PARAMS.demo], ['production', PARAMS.production],
                               ['small h=4', createParams({ n: 16, w: 16, h: 4 })]]) {
  console.log(`\n[${label}] n=${params.n} w=${params.w} h=${params.h}`);
  const kp = keygen(params);
  const pk = publicKey(kp);
  const msg = enc.encode('vote:slot=459653001,block=9f2c');

  const sig = sign(kp, msg);
  check('signature size matches signatureSize()', sig.length === signatureSize(params));
  check('sign/verify roundtrip', verify(pk, msg, sig) === true);

  const tampered = enc.encode('vote:slot=459653001,block=EVIL');
  check('tampered message fails', verify(pk, tampered, sig) === false);

  const badSig = sig.slice(); badSig[10] ^= 0xff;
  check('tampered signature fails', verify(pk, msg, badSig) === false);

  const other = publicKey(keygen(params));
  check('wrong key fails', verify(other, msg, sig) === false);

  check('truncated signature fails', verify(pk, msg, sig.slice(0, 20)) === false);
  check('empty signature fails', verify(pk, msg, new Uint8Array(0)) === false);
}

// Leaf index never repeats across many signatures
{
  console.log('\n[leaf uniqueness]');
  const kp = keygen(PARAMS.demo);
  const pk = publicKey(kp);
  const seen = new Set();
  let allOk = true;
  for (let i = 0; i < 100; i++) {
    const msg = enc.encode('slot-' + i);
    const sig = sign(kp, msg);
    const leaf = ((sig[0] << 24) | (sig[1] << 16) | (sig[2] << 8) | sig[3]) >>> 0;
    if (seen.has(leaf)) allOk = false;
    seen.add(leaf);
    if (!verify(pk, msg, sig)) allOk = false;
  }
  check('100 signatures: unique leaves, all verify', allOk && seen.size === 100);
  check('index advanced to 100', kp.index === 100);
}

// State export/import continues without reuse
{
  console.log('\n[state persistence]');
  const kp = keygen(PARAMS.demo);
  const pk = publicKey(kp);
  for (let i = 0; i < 5; i++) sign(kp, enc.encode('m' + i));
  const state = exportState(kp);
  const restored = importState(state);
  check('restored index = 5', restored.index === 5);
  check('restored root matches', Buffer.from(restored.root).equals(Buffer.from(kp.root)));
  const msg = enc.encode('after-restore');
  const sig = sign(restored, msg);
  const leaf = ((sig[0] << 24) | (sig[1] << 16) | (sig[2] << 8) | sig[3]) >>> 0;
  check('first signature after restore uses leaf 5 (no reuse)', leaf === 5);
  check('signature after restore verifies', verify(pk, msg, sig) === true);
  throws('stale state import with minIndex guard throws',
    () => importState(state, { minIndex: 6 }));
  check('fresh state import with minIndex guard passes',
    importState(state, { minIndex: 5 }).index === 5);
}

// Key exhaustion throws
{
  console.log('\n[exhaustion]');
  const tiny = createParams({ n: 16, w: 16, h: 2 }); // 4 signatures max
  const kp = keygen(tiny);
  for (let i = 0; i < 4; i++) sign(kp, enc.encode('x' + i));
  throws('5th signature on h=2 key throws', () => sign(kp, enc.encode('x5')));
}

// Serialization roundtrip
{
  console.log('\n[serialization]');
  const kp = keygen(PARAMS.demo);
  const pk = publicKey(kp);
  const bytes = serializePublicKey(pk);
  check('serialized pk size matches publicKeySize()', bytes.length === publicKeySize(PARAMS.demo));
  const pk2 = deserializePublicKey(bytes);
  const msg = enc.encode('serialize-me');
  const sig = sign(kp, msg);
  check('verify with deserialized public key', verify(pk2, msg, sig) === true);
  throws('deserialize garbage throws', () => deserializePublicKey(new Uint8Array([9, 9, 9])));
  throws('import garbage state throws', () => importState(new Uint8Array([1, 2, 3])));
}

// Deterministic keygen from seed
{
  console.log('\n[determinism]');
  const seed = new Uint8Array(48).map((_, i) => i * 7 + 1);
  const a = keygen(PARAMS.demo, seed);
  const b = keygen(PARAMS.demo, seed);
  check('same seed -> same root', Buffer.from(a.root).equals(Buffer.from(b.root)));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
