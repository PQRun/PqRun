# PQRun

**100 validators. One tab. Quantum-proof.**

PQRun is an open-source post-quantum toolkit for Solana's quantum era:
a consensus simulator you can run in a browser tab, an XMSS hash-based
signature library, our own on-chain vault program that only an XMSS
signature can spend from, and a quantum-safe wallet built on top.

> **Status: DEVNET ONLY · experimental · unaudited · no real money.**
> Nothing here is audited or safe for mainnet funds. The point is to
> build the consumer/developer layer for post-quantum Solana in the
> open, before the deadlines arrive.

## Try it live

- **Consensus demo:** https://termphone.com/pqrun/
  100 validators vote slot by slot in a 3D scene. In Quantumglow and
  Quantum Attack modes every vote is a real XMSS signature, signed and
  verified in your tab. Kill 30 validators, raise the adversary stake,
  watch finality survive — or stall.
- **Wallet:** https://termphone.com/pqrun/wallet/
  A spending pocket (Ed25519) plus a Quantum Vault only an XMSS
  signature can open, with a Shield Score and Q-day countdowns.
  Devnet SOL only; never enter a real mainnet seed.

## Devnet proof (real transactions, 11 Dec 2026)

Our own vault program is deployed on Solana devnet:

- **Program:** [`soREeBPUmAJ1LFK16oeCdAnjnUhUTjEi8shakfR5oSC`](https://explorer.solana.com/address/soREeBPUmAJ1LFK16oeCdAnjnUhUTjEi8shakfR5oSC?cluster=devnet)
- **Deploy tx:** [2CNc3m82…](https://explorer.solana.com/tx/2CNc3m82V5y89zjNHg8czXNWMkLicfVZj1VNLz33g652domUb2okxya9XZEQ3N8fQn2uX8dhoJgA2W9a3ENwDxp1?cluster=devnet)
- **Vault create + 0.05 SOL deposit:** [3yMK3SAt…](https://explorer.solana.com/tx/3yMK3SAtf7k7gSXucojir4UvD1fJjcAR3Jng9SkfWoxG6BoofJvsfKUYqASMAmRgmQmB5gRRvQz7eVqW98M5d43B?cluster=devnet)
- **XMSS-authorized withdraw, 0.04 SOL** (leaf 0, 984-byte hash-based
  signature, verified on-chain): [4Zc4jCqd…](https://explorer.solana.com/tx/4Zc4jCqdgEE5gY9bDpkxuwN5zYspffpykohYaVTtGyUH4S8D7bQftqhEdBWkbt8AjuQTfgtCne6RVmhKWCQsbPq5?cluster=devnet)
- **Replay of the same signature: rejected on-chain**
  ("leaf index 0 rejected: next unused leaf is 1"). A used one-time
  key can never authorize twice.

Full log: [`pqrun-vault/DEVNET-PROOF-2026-12-11.log`](pqrun-vault/DEVNET-PROOF-2026-12-11.log).
The same flow is runnable from the demo's Devnet panel and the wallet.

## What's in this repo

| Piece | What it is |
|---|---|
| [`demo/`](demo/) | Alpenglow / Quantumglow / Quantum Attack consensus simulator. Three.js 3D validator globe, real XMSS vote signing in-tab, kill-switch, adversary + latency sliders, devnet vault panel. Zero build step, works offline. |
| [`pqrun-xmss/`](pqrun-xmss/) | XMSS-family hash-based signatures in pure JavaScript. Zero dependencies, browser + Node, stateful-signing guards against one-time-key reuse. 36/36 tests. |
| [`pqrun-vault/`](pqrun-vault/) | Our own Solana program (Rust): a PDA vault whose funds move **only** on a valid XMSS signature verified on-chain, with sequential leaf tracking so replay fails. Live on devnet. |
| [`wallet/`](wallet/) | Quantum-safe wallet web app: PIN-locked (PBKDF2 + AES-GCM, browser-only storage), spending pocket + Quantum Vault, Shield Score 0–100, Q-day countdowns, devnet send/receive. Solana first; Ethereum/Bitcoin shown as "coming". |
| [`faucet/`](faucet/) | Tiny devnet faucet (0.1 SOL/drip, rate-limited) so demo visitors can try the vault flow. Exists because Solana closed the public RPC faucet in Dec 2026. |
| [`docs/`](docs/) | Plan summary and funding map. |

## Architecture

```
pqrun-xmss (JS library, zero deps)
   │  exact same code, vendored into the browser apps
   ├── demo/     100 validators sign XMSS votes in-tab
   ├── wallet/   vault withdrawals signed with XMSS in-tab
   └── pqrun-vault (Rust program)
                 verifies the same XMSS scheme on-chain:
                 SHA-256 truncated to 20 bytes, domain-separated,
                 WOTS+ hash chains + checksum, Merkle auth path,
                 n=20, w=16, h=6 → 64 one-time leaves,
                 984-byte signatures (fits a legacy transaction)
```

The fee payer still signs with Ed25519 (a protocol requirement today);
what XMSS protects is the vault's spending authority. Simplified XMSS
addressing — not RFC 8391 / Ax wire-compatible yet, and we say so
everywhere. When Anza's Ax spec is fully public, conforming the
library is roadmap work, not a claim we make today.

## Why now

Solana has published its post-quantum dates:

- **31 March 2027** — assets post-quantum-secure (PQ Key Registry:
  register Falcon-512 / ML-DSA-44 / SLH-DSA-128s recovery keys).
- **End of 2027** — Quantumglow consensus: BLS12-381 vote aggregation
  replaced by Anza's hash-based scheme "Ax", in the XMSS family.

The cryptography exists. What does not exist yet is the layer normal
people and developers can touch: see consensus, hold a quantum-safe
vault, know how exposed your wallet is. PQRun is that layer, built in
public. Roadmap: [`docs/PLAN.md`](docs/PLAN.md).

## Run each piece locally

```bash
# Demo (any static server; no build, no CDN, works offline)
cd demo && python3 -m http.server 8399
# open http://127.0.0.1:8399

# Wallet (same deal)
cd wallet && python3 -m http.server 8400
# open http://127.0.0.1:8400

# XMSS library tests + benchmarks (Node >= 18)
cd pqrun-xmss && npm test && npm run bench

# Wallet logic tests
node wallet/test/wallet.test.js

# Demo smoke test (simulation + XMSS, headless)
node demo/test/smoke.js

# Vault program (Solana CLI / Agave + rustup required)
cd pqrun-vault && cargo build-sbf
# deploy to devnet: see pqrun-vault/README.md
# (fund the deploy wallet once at https://faucet.solana.com —
#  the RPC airdrop faucet is closed)

# Devnet faucet (holds valueless test SOL only)
FAUCET_KEYPAIR=/path/to/keypair.json node faucet/faucet.js
```

Vendored browser libraries (Three.js r149, tweetnacl 1.0.3) are
included with source URLs and SHA-256 hashes recorded in the
respective READMEs. No runtime CDN dependency anywhere.

## Honest limits

- **Devnet only, experimental, unaudited.** No mainnet, no real funds,
  until an audit says otherwise.
- Vault parameters (n=20 truncated hashes) are demo parameters chosen
  so signatures fit legacy transactions: ~160-bit classical / ~80-bit
  quantum (Grover) preimage resistance. Not a production security
  claim.
- XMSS is stateful: one-time leaves must never repeat. The library
  guards this (index advances before signing, exhaustion throws,
  stale-state import can be refused), and the vault program enforces
  sequential leaves on-chain — but state management remains the hard
  part of XMSS, and we treat it that way.
- The simulator is not a validator; the wallet recovery flow
  (seed-proof) is an explainer today, not a shipped feature.

## License

MIT — see [LICENSE](LICENSE).
