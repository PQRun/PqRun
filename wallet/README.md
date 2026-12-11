# PQRun Wallet

Quantum-safe Solana wallet — everyday spending pocket (Ed25519) plus a
Quantum Vault only an XMSS hash-based signature can open. Solana first;
Ethereum/Bitcoin shown as "coming" in the chain switcher (disabled, honest).

**Live:** https://termphone.com/pqrun/wallet/
**Status: DEVNET ONLY · experimental · unaudited · no real money.**
Never enter a real mainnet seed. Recovery phrase is a 12-word PQRun devnet
phrase (256-word list, not BIP39).

## What works today

| Feature | Status |
|---|---|
| Create wallet (12-word phrase, shown once) | Real, in-browser |
| Import phrase | Real |
| PIN lock (PBKDF2 150k + AES-GCM, local storage only) | Real |
| Spending balance from devnet RPC | Real devnet |
| Send devnet SOL (system transfer, confirmed, explorer link) | Real devnet |
| Receive (address + copy + visual fingerprint, not a scannable QR) | Real |
| Shield Score 0–100 + Q-day countdowns (31 Mar 2027 / end-2027) | Real math |
| Vault move/withdraw with real XMSS sign+verify, live crypto panel, replay rejection | **Real devnet** since 11 Dec 2026 (program deployed) |
| Vault deposit/withdraw as real devnet transactions | **Live** — auto-activated when the program account appeared on devnet |
| Seed-proof (STARK) recovery | Explainer only — coming |
| Ethereum / Bitcoin | Coming — disabled in UI |

## Why simulation mode exists

Our own vault program (`../pqrun-vault/`, program
`soREeBPUmAJ1LFK16oeCdAnjnUhUTjEi8shakfR5oSC`) passed its local-validator
proof on 11 Dec 2026 and was **deployed to devnet the same day** after a
human funded the deploy wallet with 5 devnet SOL (Solana closed the
public RPC faucet, HTTP 410, and the web faucet bars AI agents). Devnet
proof: vault create + 0.05 SOL deposit, 0.04 SOL XMSS withdraw (leaf 0,
984-byte signature), replay rejected on-chain — tx links in
`../pqrun-vault/README.md`, log `../pqrun-vault/DEVNET-PROOF-2026-12-11.log`.
The wallet checks the program account on every load, so vault actions are
now real devnet transactions; simulation remains only as a labelled
fallback if the program account is ever absent. On-chain results are
never faked.

## Architecture

- `index.html`, `css/wallet.css` — mobile-first dark fintech UI, no external assets
- `js/core.js` — pure logic (phrase, PIN crypto, Shield Score, countdowns,
  simulation vault rules), unit-tested in Node
- `js/app.js` — UI, devnet RPC, transaction building, live XMSS panel
- `js/xmss.js` — exact pqrun-xmss library code (generated copy, sha256
  `90d8360a81e29f8cb1a1b46ec50c2682b43a0335717119ea3c90779ae51416f0`)
- `js/vendor/nacl.min.js` — tweetnacl 1.0.3 vendored (jsDelivr, sha256
  `973cc5733cc7432e30ee4682098f413094f494bccf76a567c23908c5035ddbbc`)
- XMSS vault params n=20, w=16, h=6 — 64 one-time leaves, 984-byte
  signatures, matching the on-chain program. Leaf state persists inside the
  PIN-encrypted blob; export/import guards against leaf reuse.
- Multi-chain-ready: chain switcher + per-chain pockets model; Solana is
  the only live chain.

## Tests

```
node test/wallet.test.js   # 8 tests: phrase, base58, derivation, PIN
                           # encrypt/decrypt + wrong PIN, Shield Score,
                           # countdowns, sim vault + real XMSS + replay
```

Library (`../pqrun-xmss`) 36/36 and demo smoke test also pass.

## Devnet vault status

Done: the deploy wallet was funded once by a human with 5 devnet SOL
via https://faucet.solana.com and the vault program was deployed to
devnet on 11 Dec 2026. Wallet vault actions are live devnet
transactions (proof links in `../pqrun-vault/README.md`).
