# PQRun demo

**100 validators. One tab. Quantum-proof.**

A single-page simulator of Solana's Alpenglow / Quantumglow consensus.
100 validators vote slot by slot; in Quantumglow and Quantum Attack
modes every vote is a **real XMSS hash-based signature**, signed and
verified in your browser tab using the exact code of the
[pqrun-xmss library](../pqrun-xmss/).

Live preview: https://termphone.com/pqrun/ (domain pqrun.com/.dev to follow).

## 3D scene (Three.js)

The validator mesh is a real-time Three.js scene (`js/scene3d.js`):
100 glowing validators on a fibonacci sphere (stake-weighted size),
vote pulses arcing into the certificate core, a shockwave ring on
every finality, killed validators sinking dark, adversaries pulsing
red-orange, a stall state that dims and freezes the globe, and in
Quantum Attack mode two globes side by side — EC nodes shattering
into shards while the XMSS globe keeps finalizing. Drag to orbit,
scroll/pinch to zoom, gentle auto-rotate when idle.

- **Vendored library:** `js/vendor/three.min.js` — Three.js **r149**
  (last clean UMD build; r150+ UMD builds print a deprecation warning),
  downloaded from the official jsDelivr CDN:
  `https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js`
  SHA-256: `8a5f7249903b54d30f79f708699d2fed2d6a1d0741a4cd41377d1f01bb5a2271`
  (608,081 bytes, MIT license). No runtime CDN dependency — the page
  still works fully offline.
- **Performance:** instanced meshes + pooled particles (~a dozen draw
  calls), pixel ratio capped at 1.75, rendering skipped while the tab
  is hidden. Built to stay smooth on a mid-range Android phone.
- **Fallback:** if WebGL or Three.js is unavailable, the original 2D
  canvas renders instead; simulation and XMSS signing are identical.
- The scene is presentation only — consensus and crypto logic live in
  `js/app.js` / `js/xmss.js` and are covered by the smoke test below.

## Run it

```bash
cd demo
python3 -m http.server 8399
# open http://127.0.0.1:8399
```

Any static server works. No build step, no CDN, no external requests —
the page works offline. (Opening `index.html` via `file://` also works
in most browsers, but a local server is the supported path.)

First load generates 100 real XMSS keypairs in the tab (~4 seconds,
progress shown). Nothing leaves the browser.

## What you can do

- **Three modes**
  - *Alpenglow* — today's consensus; BLS votes simulated, ~1,000-byte
    aggregate certificate. Fast, but elliptic-curve.
  - *Quantumglow* — 2027 consensus; every vote a real XMSS signature.
  - *Quantum Attack* — side by side: an attacker breaks EC/BLS
    validators one by one until that chain stalls; the XMSS side keeps
    finalizing.
- **Kill 30 validators** — watch finality drop to the slow path (70%
  stake, two rounds) and survive. Revive them.
- **Adversary stake slider** — adversaries withhold votes. Push
  adversary + offline past ~40% of stake and the chain **stalls**, with
  a banner saying why. That is Votor's 20+20 resilience model, honestly
  enforced.
- **Network latency slider** — simulated finality scales with it
  (default 60 ms → ~120–150 ms fast-path finality, Alpenglow's target).
- **Stake distribution** — equal vs mainnet-like skewed; dot size shows
  stake, and killing big validators hurts more.
- Pause and 0.5×/1×/2× speed.

## How it works

- **Consensus:** faithful Votor rules — fast path finalizes in one round
  at ≥80% voting stake, slow path in two rounds at 60% thresholds,
  below 60% no finality. Leader rotates among honest validators.
- **Crypto:** each validator owns an XMSS keypair (demo parameters
  n=24, w=16, h=5 → 32 signatures per key, 1,348-byte signatures).
  Vote messages are signed and verified for real, budgeted across
  animation frames so the UI stays smooth; the panel shows measured
  crypto milliseconds per slot and a running verified count. When a
  validator's tree is exhausted it rekeys live (event log shows it) —
  leaf reuse never happens.
- **Certificate honesty:** the panel compares the XMSS certificate
  (e.g. 80 signatures ≈ 108 KB) against today's ~1,000-byte BLS
  aggregate. Hash-based safety is bigger; Anza's Ax scheme exists to
  shrink that gap.
- `js/xmss.js` is generated from `../pqrun-xmss/index.js` by
  `../pqrun-xmss/tools/build-demo-copy.mjs` — the demo runs exactly the
  library code. Regenerate after library changes; do not edit by hand.

## Measured (build VM, Node v24.22.1; browser varies)

| Metric | Value |
|---|---|
| XMSS keygen (demo params, per validator) | ~41 ms |
| 100 keypairs at load (progressive) | ~4.1 s |
| XMSS sign / verify (n=24, w=16) | 0.58 ms / 0.71 ms |
| One slot crypto (100 sign + 100 verify) | ~130 ms, spread across frames |
| Signature size (demo params) | 1,348 B |
| Certificate, 80 XMSS signatures | 107,840 B (vs ~1,000 B BLS) |

Full parameter benchmarks: see `../pqrun-xmss/README.md`.

## Verify it yourself

```bash
node test/smoke.js          # headless DOM-stub run of the real app logic
cd ../pqrun-xmss && npm test  # 36 library checks
```

The smoke test loads the real `xmss.js` + `app.js`, generates the 100
keypairs, runs slots, kills 30 validators (expects slow path), pushes
adversary stake to 60% (expects a stall), revives (expects recovery),
and switches through all three modes.

## Honest limits

- Simulator, not a validator. Network, latency and finality times are
  simulated; signatures are real.
- XMSS implementation is experimental and unaudited; simplified
  addressing, not RFC 8391 wire-compatible, no Ax/Quantumglow
  compatibility claim yet.
- Demo parameters (h=5) trade key lifetime for fast in-browser keygen;
  production parameters (n=32, h=10) are in the library.
- Not affiliated with Solana Foundation or Anza.
