# pqrun-xmss

XMSS-family hash-based signatures in pure JavaScript. Zero dependencies,
browser + Node, MIT.

Built for Solana's post-quantum era: the Solana Foundation targets
post-quantum asset security by 31 March 2027 (PQ Key Registry) and
Quantumglow consensus — BLS12-381 replaced by the hash-based scheme Ax,
in the XMSS family — by the end of 2027. This library is the open,
hackable XMSS core underneath the [PQRun demo](../demo/), where 100
simulated validators sign real XMSS votes in a browser tab.

## What it is

- **WOTS+ one-time signatures** (hash chains, base-w message digits +
  checksum digits) under a **Merkle tree** of height `h`. A signature is
  the WOTS+ signature plus the authentication path to the root.
- Security rests only on **SHA-256 preimage resistance**. No elliptic
  curves, so Shor's algorithm does not apply.
- Stateful signing with hard guards: leaf index advances before signing,
  exhaustion throws, stale-state import can be refused with `minIndex`.

## Install

```bash
npm install pqrun-xmss
```

(Not yet published to npm — v0.1.0 is package-ready; until then, vendor
the single `index.js` file. It has zero dependencies.)

## Usage

```js
import {
  PARAMS, createParams, keygen, publicKey, sign, verify,
  serializePublicKey, deserializePublicKey, exportState, importState
} from 'pqrun-xmss';

// 128 signatures per key, fast in a browser
const kp = keygen(PARAMS.demo);
const pk = publicKey(kp);

const msg = new TextEncoder().encode('vote:slot=459653001');
const sig = sign(kp, msg);              // consumes one one-time leaf
console.log(verify(pk, msg, sig));      // true

// Persist state after EVERY signature, before releasing it:
const state = exportState(kp);          // contains secret seed — guard it
const restored = importState(state, { minIndex: kp.index });

// Custom parameters: tree height, Winternitz w, hash bytes n
const big = keygen(createParams({ n: 32, w: 16, h: 10 })); // 1024 sigs
```

## API

| Function | Description |
|---|---|
| `createParams({n, w, h})` | Validate/build a parameter set (n: 16–32, w: 4/16/256, h: 1–16) |
| `PARAMS.demo` / `PARAMS.production` | Presets: n=24,w=16,h=7 / n=32,w=16,h=10 |
| `keygen(params?, seed?)` | New stateful keypair; deterministic if seed (2n bytes) given |
| `publicKey(kp)` | Extract `{params, pkSeed, root}` |
| `sign(kp, msg)` | Sign; advances leaf index first; throws on exhaustion |
| `verify(pk, msg, sig)` | Boolean; never throws on bad input |
| `serializePublicKey(pk)` / `deserializePublicKey(bytes)` | Public key bytes roundtrip |
| `exportState(kp)` / `importState(bytes, {minIndex})` | Persist/restore signing state safely |
| `signatureSize(params)` / `publicKeySize(params)` | Byte sizes |
| `sha256(msg)` | The synchronous SHA-256 used internally |

TypeScript definitions included (`index.d.ts`).

## Measured numbers

Node v24.22.1 on the build VM (single core, pure JS). Reproduce with
`npm run bench`. Browser numbers will vary by device.

| Preset | Params | Sigs/key | Public key | Signature | Keygen | Sign | Verify |
|---|---|---|---|---|---|---|---|
| demo | n=24, w=16, h=7 | 128 | 52 B | 1,396 B | ~177 ms | 0.58 ms | 0.71 ms |
| production | n=32, w=16, h=10 | 1,024 | 68 B | 2,468 B | ~2,612 ms | 1.13 ms | 1.46 ms |

### Parameter trade-offs (measured)

Height sweep (n=24, w=16) — keygen doubles per level, signature grows slowly:

| h | Sigs/key | Signature | Keygen |
|---|---|---|---|
| 4 | 16 | 1,324 B | 20 ms |
| 6 | 64 | 1,372 B | 130 ms |
| 7 | 128 | 1,396 B | 158 ms |
| 8 | 256 | 1,420 B | 312 ms |
| 10 | 1,024 | 1,468 B | 1,248 ms |

Winternitz sweep (n=24, h=7) — bigger w = smaller signatures, slower chains:

| w | Signature | Keygen | Sign | Verify |
|---|---|---|---|---|
| 4 | 2,596 B | 83 ms | 0.39 ms | 0.31 ms |
| 16 | 1,396 B | 156 ms | 0.58 ms | 0.68 ms |
| 256 | 796 B | 1,251 ms | 4.32 ms | 5.69 ms |

Hash-size sweep (w=16, h=7) — bigger n = more security margin, bigger everything:

| n | Public key | Signature | Keygen | Sign | Verify |
|---|---|---|---|---|---|
| 16 | 36 B | 676 B | 135 ms | 0.37 ms | 0.49 ms |
| 24 | 52 B | 1,396 B | 156 ms | 0.61 ms | 0.76 ms |
| 32 | 68 B | 2,372 B | 325 ms | 1.15 ms | 1.40 ms |

For scale: a finality certificate of 80 demo-parameter XMSS signatures is
111,680 bytes, versus ~1,000 bytes for today's BLS aggregate certificate
in Alpenglow. That size gap is the honest price of hash-based safety, and
exactly what Anza's Ax scheme is designed to shrink toward packet size.

## Security notes — read this

- **Experimental and unaudited.** Do not protect real funds with this yet.
- **State reuse is catastrophic.** Each Merkle leaf signs exactly once.
  Signing twice with one leaf leaks chain intermediates and enables
  forgery. This library advances the index before signing and throws on
  exhaustion, but if *you* restore an old exported state and sign again,
  no library can save you. Persist the advanced state after every
  signature, before releasing it. Use the `minIndex` guard on import.
- **XMSS-family, not RFC 8391 wire-compatible.** Construction follows the
  RFC 8391 family (WOTS+ + Merkle authentication paths) with simplified
  domain separation instead of ADRS addressing.
- **No Ax/Quantumglow compatibility claim.** Quantumglow's Ax is Anza's
  custom hash-based scheme; conforming to its spec is future work once
  the specification is public and stable.
- Demo parameters (n=24) give ~192-bit classical / ~96-bit quantum
  preimage resistance. For long-lived keys use n=32.

## Tests

```bash
npm test   # 36 checks, plain Node, no framework
npm run bench
```

Coverage: sign/verify roundtrip at three parameter sets, tampered
message/signature, wrong key, truncated signatures, leaf uniqueness over
100 signatures, state export/import without reuse, stale-state refusal,
key exhaustion, serialization roundtrip, deterministic keygen, SHA-256
known vector.

## License

MIT
