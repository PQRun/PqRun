/* PQRun devnet faucet — drips 0.1 devnet SOL to demo visitors.
 *
 * Why this exists: Solana closed the public RPC faucet (requestAirdrop
 * returns HTTP 410 since Dec 2026), so the PQRun devnet demo funds its
 * throwaway fee-payer from this small faucet instead. DEVNET ONLY: the
 * keypair holds valueless test SOL. Never put mainnet funds in
 * this wallet.
 *
 * Env: FAUCET_KEYPAIR (path to 64-byte JSON array), PORT (default 8385),
 *      DRIP_LAMPORTS (default 100000000 = 0.1 SOL)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 8385);
const DRIP = Number(process.env.DRIP_LAMPORTS || 100000000);
const RPC = process.env.RPC_URL || 'https://api.devnet.solana.com'; // override only for local-validator proof
const secret = Uint8Array.from(JSON.parse(fs.readFileSync(process.env.FAUCET_KEYPAIR, 'utf8')));
const seed = secret.slice(0, 32);
const pubkey = secret.slice(32, 64);
// Ed25519 PKCS8 DER prefix for a raw 32-byte seed
const der = Buffer.concat([
  Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seed)]);
const keyObject = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58encode(bytes) {
  const digits = [0];
  for (const byte of bytes) {
    let carry = byte;
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) { digits.push(carry % 58); carry = (carry / 58) | 0; }
  }
  let out = '';
  let k = 0;
  for (; k < bytes.length && bytes[k] === 0; k++) out += '1';
  if (k === bytes.length) return out; // all-zero key: one '1' per byte
  for (let m = digits.length - 1; m >= 0; m--) out += B58[digits[m]];
  return out;
}
function b58decode(str) {
  const bytes = [0];
  for (const ch of str) {
    const idx = B58.indexOf(ch);
    if (idx < 0) throw new Error('bad base58');
    let carry = idx;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  let leading = 0;
  while (leading < str.length && str[leading] === '1') leading++;
  const sig = [];
  for (let k = bytes.length - 1; k >= 0; k--) {
    if (sig.length === 0 && bytes[k] === 0) continue;
    sig.push(bytes[k]);
  }
  return Buffer.concat([Buffer.alloc(leading), Buffer.from(sig)]);
}
const FAUCET_ADDR = b58encode(pubkey);

async function rpc(method, params) {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error));
  return j.result;
}

function compactU16(n) {
  const out = [];
  do { let b = n & 0x7f; n >>= 7; if (n > 0) b |= 0x80; out.push(b); } while (n > 0);
  return Buffer.from(out);
}

async function drip(toAddr) {
  const to = b58decode(toAddr);
  if (to.length !== 32) throw new Error('invalid address');
  const bal = await rpc('getBalance', [FAUCET_ADDR]);
  if (bal.value < DRIP + 10000) throw new Error('faucet empty — mine more devnet SOL');
  const bh = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const blockhash = b58decode(bh.value.blockhash);
  const systemId = Buffer.alloc(32);
  const data = Buffer.alloc(12);
  data.writeUInt32LE(2, 0); // SystemProgram::Transfer
  data.writeBigUInt64LE(BigInt(DRIP), 4);
  const message = Buffer.concat([
    Buffer.from([1, 0, 1]), // 1 signer, 0 readonly signed, 1 readonly unsigned
    compactU16(3), pubkey, to, systemId,
    blockhash,
    compactU16(1),
    Buffer.from([2]), compactU16(2), Buffer.from([0, 1]),
    compactU16(data.length), data,
  ]);
  const signature = crypto.sign(null, message, keyObject);
  const wire = Buffer.concat([compactU16(1), signature, message]);
  const sig = await rpc('sendTransaction',
    [wire.toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
  return sig;
}

const lastDrip = new Map(); // ip or address -> timestamp
const COOLDOWN_MS = 10 * 60 * 1000;
function rateLimited(key) {
  const now = Date.now();
  const prev = lastDrip.get(key) || 0;
  if (now - prev < COOLDOWN_MS) return true;
  lastDrip.set(key, now);
  return false;
}

const server = http.createServer((req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET' && req.url === '/health') {
    return rpc('getBalance', [FAUCET_ADDR])
      .then(b => send(200, { ok: true, faucet: FAUCET_ADDR, balanceLamports: b.value, dripLamports: DRIP }))
      .catch(e => send(502, { ok: false, error: String(e.message || e) }));
  }
  if (req.method !== 'POST' || req.url !== '/drip') return send(404, { error: 'not found' });
  let body = '';
  req.on('data', c => { body += c; if (body.length > 4096) req.destroy(); });
  req.on('end', async () => {
    try {
      const { address } = JSON.parse(body || '{}');
      if (!address || typeof address !== 'string') return send(400, { error: 'address required' });
      const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
      if (rateLimited('ip:' + ip) || rateLimited('addr:' + address)) {
        return send(429, { error: 'rate limited — one drip per 10 minutes' });
      }
      const sig = await drip(address);
      send(200, { signature: sig, lamports: DRIP, faucet: FAUCET_ADDR });
    } catch (e) {
      send(502, { error: String(e.message || e) });
    }
  });
});
server.listen(PORT, '0.0.0.0', () =>
  console.log(`pqrun-faucet ${FAUCET_ADDR} listening on ${PORT}, drip ${DRIP} lamports`));
