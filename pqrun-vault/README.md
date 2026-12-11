# pqrun-vault

Our own Solana vault program: funds are released **only** by a valid XMSS
(hash-based, post-quantum) signature from the
[pqrun-xmss](../pqrun-xmss) library, verified on-chain. No elliptic-curve
key can spend from the vault.

**DEVNET ONLY. Experimental, unaudited. Never use on mainnet or with real
funds.**

- **Program ID (devnet):** `soREeBPUmAJ1LFK16oeCdAnjnUhUTjEi8shakfR5oSC`
- **Deploy status: LIVE ON DEVNET 2026-12-11** (38 KB `.so`, Solana CLI
  4.4.2 / cargo-build-sbf). Deploy tx
  `2CNc3m82V5y89zjNHg8czXNWMkLicfVZj1VNLz33g652domUb2okxya9XZEQ3N8fQn2uX8dhoJgA2W9a3ENwDxp1`
  (slot 531827191), program account verified executable via devnet RPC.
  End-to-end devnet proof the same day (full log
  `DEVNET-PROOF-2026-12-11.log`): vault PDA
  `6Njc1cdYG1ioLbs2CYoLRUpKnJDDa1yZZHQVyg9Hwiak`, create + 0.05 SOL
  deposit tx
  `3yMK3SAtf7k7gSXucojir4UvD1fJjcAR3Jng9SkfWoxG6BoofJvsfKUYqASMAmRgmQmB5gRRvQz7eVqW98M5d43B`,
  0.04 SOL XMSS-authorized withdraw (leaf 0, 984-byte signature) tx
  `4Zc4jCqdgEE5gY9bDpkxuwN5zYspffpykohYaVTtGyUH4S8D7bQftqhEdBWkbt8AjuQTfgtCne6RVmhKWCQsbPq5`,
  replay of the same signature rejected on-chain ("leaf index 0
  rejected: next unused leaf is 1"). Explorer:
  https://explorer.solana.com/address/soREeBPUmAJ1LFK16oeCdAnjnUhUTjEi8shakfR5oSC?cluster=devnet
  Earlier the same day it was proven on a local validator
  (`LOCAL-PROOF-2026-12-11.log`), which caught and fixed three real bugs
  before devnet deploy: base58 decode of the all-ones system program
  (33 bytes), base58 encode of all-zero keys, and the PDA account meta
  in Init not marked signer for `invoke_signed` CreateAccount. Funding
  note: Solana closed the public RPC faucet in Dec 2026
  (`requestAirdrop` → HTTP 410) and the web faucet bars AI agents, so
  the deploy wallet was funded once by a human with 5 devnet SOL via
  https://faucet.solana.com; 1 SOL of that now floats the PQRun demo
  faucet (`ppxGwGvMbn4BBsL9S63Ln577gREszWCnJZVUeEvn8t2`, 0.1 SOL/drip).
- **XMSS parameters (fixed):** n=20, w=16, h=6 — 64 one-time leaves,
  984-byte signatures (fits a legacy transaction).
- **Route chosen:** our own program (Route B), not Blueshift's
  Winterwallet — that program exists on devnet
  (`winter5vMwvf51xrSVPTxbAAD6qiSTmPeRTSizMCQCa`, verified executable via
  devnet RPC 2026-12-11) but speaks its own WOTS scheme, not pqrun-xmss,
  and the user explicitly chose our own vault.

## How it works

Vault account is a PDA with seeds `["pqrun-vault", root]`, storing the XMSS
root, pkSeed, and `next_index` — the only leaf allowed to authorize next.

- **Init** (`[0, root, pkSeed]`): creates the PDA vault.
- **Deposit:** plain system transfer to the vault PDA.
- **Withdraw** (`[1, amount u64 LE, signature]`): anyone may submit; the
  program verifies the XMSS signature over
  `"PQRUN-WITHDRAW-V1" || vault || recipient || amount`, requires the
  signature's leaf index to equal `next_index`, then increments it before
  moving lamports. A used one-time key can never authorize twice —
  replaying the same signature fails on-chain. The vault keeps its
  rent-exempt reserve so it survives for the next withdrawal.

Verification mirrors pqrun-xmss exactly: SHA-256 truncated to 20 bytes,
domain-separated (`CHAIN=0x02, LEAF=0x03, NODE=0x04, MSG=0x05`), WOTS+
hash chains with checksum digits, Merkle authentication path to the root.

## Build & deploy (devnet)

```bash
# Solana CLI (Agave) + rustup required
cargo build-sbf
solana config set --url devnet
# fund the deploy wallet once at https://faucet.solana.com (5 SOL covers
# deployment + the demo faucet float; RPC airdrop is closed)
solana program deploy \
  --keypair deploy-wallet.json \
  --program-id target/deploy/pqrun_vault-keypair.json \
  target/deploy/pqrun_vault.so
```

Deploy wallet (devnet, throwaway): `G4Jtg5TfJbiEYMwqiDWgbjPREjMLFcSrLD4ewDP77x4i`

## Honest limits

- n=20 truncated hashes: ~160-bit classical / ~80-bit quantum (Grover)
  preimage resistance. Demo parameters, chosen so signatures fit legacy
  transactions — not a production security claim.
- Unaudited, simplified XMSS addressing (not RFC 8391 / Ax wire-compatible).
- The fee payer still signs with Ed25519 (protocol requirement today);
  the vault's spending authority is what XMSS protects.
- Program upgrade authority is the deploy wallet (an Ed25519 key) — fine
  for a devnet demo, noted honestly.
