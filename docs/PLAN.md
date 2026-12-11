# PQRun — Plan summary

**Quantumglow consensus in a browser tab, with real XMSS signatures.**
Global audience. Open source (MIT). Free distribution.

Hook: *"Solana consensus, running in your browser tab. Quantum-proof."*

## The product in one line

Open one link: 100 Solana validators vote inside your browser tab, every
vote signed with a real hash-based XMSS signature — the family of
cryptography Solana's consensus will use by the end of 2027 — blocks
finalize in ~150 ms, and one button lets you kill 30 validators or run
a quantum attack to see how the chain survives. Underneath sits an
open-source XMSS library, our own on-chain vault program, and a
quantum-safe wallet. **The simulator is the viral surface; the library
and vault are the standard underneath.**

## Why now

| Date | Event |
|---|---|
| 21 Oct 2026 | Alpenglow (Votor) live on mainnet, epoch 1064. Finality 12.8 s → ~100–150 ms |
| 30 Jul 2026 | Anza publishes Quantumglow — BLS12-381 replaced by hash-based "Ax" (XMSS family) |
| 1 Dec 2026 | Anza prototype cluster: every signature post-quantum, ~18,400 TPS |
| 3 Dec 2026 | Solana Foundation roadmap: **assets PQ-secure by 31 Mar 2027** (PQ Key Registry), **Quantumglow consensus by end of 2027** |
| 9 Dec 2026 | Solana Post-Quantum Working Group formed |

2027 is Solana's quantum year and the dates are public. The
consumer/developer layer is still empty: consensus you can see, a
vault normal people can use, a wallet that tells you how exposed you
are. PQRun builds that layer in public.

## The consensus being simulated, faithfully

**Alpenglow / Votor (today):** votes go validator-to-validator, not
on-chain. Fast path ≥80% stake in one round → finality ~100–150 ms.
Slow path: 60% thresholds over two rounds. 20+20 resilience model
(~20% adversarial + ~20% offline stake, still safe). Votes are
BLS12-381 today — elliptic-curve, quantum-vulnerable.

**Quantumglow (end of 2027):** BLS replaced by Ax, Anza's custom
hash-based scheme in the NIST XMSS family. Hash-based means Shor's
algorithm does not apply; security rests on hash one-wayness.
Signatures must fit one network packet and verify fast — which is why
hash-based was chosen over lattice for consensus.

**Simulator modes:** Alpenglow (today), Quantumglow (real XMSS votes),
Quantum Attack (side by side: EC validators shatter, XMSS validators
keep finalizing). Controls: kill-switch, adversary stake slider,
latency slider, stake distribution (equal vs mainnet-like).

## Phases

- **Phase 0 — Demo (done, Dec 2026):** 100 validators, Votor fast/slow
  path, real XMSS vote signing, Three.js 3D scene, kill-switch,
  quantum attack mode. Live at https://termphone.com/pqrun/
- **Phase 1 — Library + vault + wallet (done, Dec 2026):**
  pqrun-xmss library (36/36 tests), our own vault program deployed to
  devnet with explorer proof (deposit, XMSS withdraw, replay
  rejected), quantum-safe wallet live at
  https://termphone.com/pqrun/wallet/
- **Phase 2 — Public launch + library v0.1 (Dec 2026 – Jan 2027):**
  public repo, build in public, library docs/benchmarks/test vectors,
  developer outreach.
- **Phase 3 — March 2027 wave:** when the PQ Key Registry reaches
  devnet/mainnet, add registry countdown + "check your wallet"
  readiness tooling ahead of the 31 Mar 2027 asset deadline.
- **Phase 4 — Through 2027:** track the Ax spec and conform the
  library when it is fully public; connect to Quantumglow testnet
  when it exists; audit before any mainnet or real-funds use; be
  ready and standing on activation day at the end of 2027.

## Honest limits

- The simulator is not a validator.
- Ax is Anza's custom scheme; no compatibility claim until its full
  spec is public and conformance work is done.
- The XMSS library and vault are experimental and unaudited; demo
  parameters (n=20) are chosen so signatures fit legacy transactions.
- Audit is required before real-funds use. We do not sell fear:
  no known machine breaks Ed25519 today; the deadlines above are
  Solana's own published migration plan.

Funding routes are mapped in [FUNDING-MAP.md](FUNDING-MAP.md).
