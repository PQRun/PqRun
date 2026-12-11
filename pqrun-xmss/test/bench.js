// pqrun-xmss benchmark — plain Node. Run: node test/bench.js
import {
  PARAMS, createParams, keygen, publicKey, sign, verify,
  signatureSize, publicKeySize
} from '../index.js';

const enc = new TextEncoder();
const msg = enc.encode('vote:slot=459653001,block=9f2c');

function benchParams(label, p) {
  let t0 = performance.now();
  const kp = keygen(p);
  const keygenMs = performance.now() - t0;

  const N = Math.min(100, p.leaves);
  const sigs = [];
  t0 = performance.now();
  for (let i = 0; i < N; i++) sigs.push(sign(kp, msg));
  const signMs = (performance.now() - t0) / N;

  const pk = publicKey(kp);
  t0 = performance.now();
  let ok = 0;
  for (let i = 0; i < N; i++) if (verify(pk, msg, sigs[i])) ok++;
  const verifyMs = (performance.now() - t0) / N;

  console.log(
    `${label.padEnd(28)} n=${p.n} w=${String(p.w).padEnd(3)} h=${String(p.h).padEnd(3)} ` +
    `sigs/key=${String(p.leaves).padEnd(6)} pk=${publicKeySize(p)}B sig=${signatureSize(p)}B ` +
    `keygen=${keygenMs.toFixed(1)}ms sign=${signMs.toFixed(3)}ms verify=${verifyMs.toFixed(3)}ms ` +
    `(verified ${ok}/${N})`);
  return { keygenMs, signMs, verifyMs };
}

console.log('pqrun-xmss benchmark — Node ' + process.version);
console.log('--- presets ---');
const demo = benchParams('demo', PARAMS.demo);
benchParams('production', PARAMS.production);

console.log('--- height sweep (n=24, w=16) ---');
for (const h of [4, 6, 7, 8, 10]) benchParams(`h=${h}`, createParams({ n: 24, w: 16, h }));

console.log('--- Winternitz sweep (n=24, h=7) ---');
for (const w of [4, 16, 256]) benchParams(`w=${w}`, createParams({ n: 24, w, h: 7 }));

console.log('--- hash size sweep (w=16, h=7) ---');
for (const n of [16, 24, 32]) benchParams(`n=${n}`, createParams({ n, w: 16, h: 7 }));

console.log('\n--- PQRun demo load (100 validators, demo params) ---');
console.log(`keygen x100:        ${(demo.keygenMs * 100 / 1000).toFixed(2)}s total`);
console.log(`one slot crypto:    ${((demo.signMs + demo.verifyMs) * 100).toFixed(1)}ms (100 sign + 100 verify)`);
console.log(`certificate (80):   ${signatureSize(PARAMS.demo) * 80} bytes of XMSS signatures`);
console.log(`vs BLS aggregate:   ~1000 bytes (today's Alpenglow certificate, for scale)`);
