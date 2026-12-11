# pqrun-faucet

Tiny devnet faucet for the PQRun demo. Solana closed the public RPC faucet
in Dec 2026 (`requestAirdrop` returns HTTP 410), so the demo's throwaway
fee-payer is funded from here instead: **0.1 devnet SOL per drip**, one
drip per IP/address per 10 minutes.

**DEVNET ONLY.** The keypair holds valueless test SOL. Never put mainnet
funds in this wallet.

- `POST /drip { "address": "..." }` → `{ signature, lamports, faucet }`
- `GET /health` → `{ ok, faucet, balanceLamports, dripLamports }`
- Env: `FAUCET_KEYPAIR` (64-byte JSON array path), `PORT` (8385),
  `DRIP_LAMPORTS` (100000000)

Run: `FAUCET_KEYPAIR=/opt/pqrun-faucet/keypair.json node faucet.js`
Behind Caddy at `termphone.com/pqrun/faucet/*` → `172.16.2.1:8385`
(handle_path strips the prefix, so the service sees `/drip` and `/health`).

Refill: send devnet SOL to the faucet address (from `/health`) — via
https://faucet.solana.com while the RPC faucet stays closed.
