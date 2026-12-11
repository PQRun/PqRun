/* GENERATED from pqrun-xmss/index.js by tools/build-demo-copy.mjs — do not edit.
   This is the exact library code, wrapped for browser-global use. */
(function (global) {
/**
 * pqrun-xmss — XMSS-family hash-based signatures for Solana's post-quantum era.
 *
 * Construction (RFC 8391 family, simplified addressing):
 *   - WOTS+ one-time signatures: hash chains of length w-1; message digits
 *     in base w plus checksum digits (stops forgery by advancing chains).
 *   - Merkle tree of height h over 2^h WOTS+ public keys. A signature is
 *     the WOTS+ signature plus the authentication path to the root.
 *   - Security rests only on SHA-256 preimage resistance. No elliptic
 *     curves, so Shor's algorithm does not apply.
 *
 * Honest limits — read before use:
 *   - Simplified domain separation instead of RFC 8391 ADRS addressing.
 *     NOT wire-compatible with RFC 8391 or Anza's Ax (Quantumglow).
 *     Ax-spec conformance is future work; no compatibility claim is made.
 *   - Experimental and unaudited. Do not protect real funds with this yet.
 *   - STATE IS LIFE: each leaf signs exactly once. sign() advances the
 *     index before signing and throws on exhaustion. If you persist state,
 *     persist the ADVANCED index before releasing the signature. Restoring
 *     an old state backup and signing again reuses a leaf and can leak
 *     the key. There is no safe way around this in XMSS.
 *
 * Zero dependencies. Works in Node >= 18 and modern browsers.
 * MIT License.
 */

// ---------------------------------------------------------------------------
// SHA-256 (FIPS 180-4), synchronous, scratch-buffer based.
// Synchronous because XMSS needs thousands of small hashes per signature;
// SubtleCrypto's async API would drown in promise overhead.
// ---------------------------------------------------------------------------

const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);
const W = new Int32Array(64);
const SCRATCH = new Uint8Array(4096);

function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

/** Hash msg[0..len) into out[0..32). Internal fast path, no allocation. */
function sha256Into(msg, len, out) {
  const paddedLen = ((len + 72) >> 6) << 6; // len + 1 + 8 rounded up to 64
  const buf = paddedLen <= SCRATCH.length ? SCRATCH : new Uint8Array(paddedLen);
  buf.set(msg.subarray(0, len));
  buf[len] = 0x80;
  buf.fill(0, len + 1, paddedLen - 8);
  const bitLen = len * 8;
  buf[paddedLen - 1] = bitLen & 0xff;
  buf[paddedLen - 2] = (bitLen >>> 8) & 0xff;
  buf[paddedLen - 3] = (bitLen >>> 16) & 0xff;
  buf[paddedLen - 4] = (bitLen >>> 24) & 0xff;
  buf[paddedLen - 5] = 0; buf[paddedLen - 6] = 0;
  buf[paddedLen - 7] = 0; buf[paddedLen - 8] = 0;

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

  for (let block = 0; block < paddedLen; block += 64) {
    let i;
    for (i = 0; i < 16; i++) {
      const o = block + i * 4;
      W[i] = (buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3];
    }
    for (i = 16; i < 64; i++) {
      const w15 = W[i - 15], w2 = W[i - 2];
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let j = 0; j < 8; j++) {
    out[j * 4] = (hs[j] >>> 24) & 0xff;
    out[j * 4 + 1] = (hs[j] >>> 16) & 0xff;
    out[j * 4 + 2] = (hs[j] >>> 8) & 0xff;
    out[j * 4 + 3] = hs[j] & 0xff;
  }
  return out;
}

/** SHA-256 of a Uint8Array. Returns a fresh Uint8Array(32). */
function sha256(msg) {
  return sha256Into(msg, msg.length, new Uint8Array(32));
}

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

/**
 * Create/validate a parameter set.
 * @param {{n?:number, w?:number, h?:number}} opts
 *   n: hash bytes used (16..32), w: Winternitz parameter (4|16|256),
 *   h: Merkle tree height (1..16) — key signs at most 2^h messages.
 */
function createParams(opts = {}) {
  const p = { n: opts.n ?? 24, w: opts.w ?? 16, h: opts.h ?? 7 };
  if (!Number.isInteger(p.n) || p.n < 16 || p.n > 32) {
    throw new Error('n must be an integer in [16, 32]');
  }
  if (![4, 16, 256].includes(p.w)) throw new Error('w must be 4, 16 or 256');
  if (!Number.isInteger(p.h) || p.h < 1 || p.h > 16) {
    throw new Error('h must be an integer in [1, 16]');
  }
  const logW = Math.log2(p.w);
  p.len1 = Math.ceil((8 * p.n) / logW);
  p.len2 = Math.floor(Math.log2(p.len1 * (p.w - 1)) / logW) + 1;
  p.len = p.len1 + p.len2;
  p.leaves = 2 ** p.h;
  return Object.freeze(p);
}

/** Preset parameter sets. */
const PARAMS = Object.freeze({
  /** Demo-tuned: fast keygen/sign in a browser, 128 signatures per key. */
  demo: createParams({ n: 24, w: 16, h: 7 }),
  /** XMSS-SHA2_10_256 dimensions: 1024 signatures per key, slower keygen. */
  production: createParams({ n: 32, w: 16, h: 10 })
});

/** Signature size in bytes for a parameter set. */
function signatureSize(p) {
  return 4 + p.len * p.n + p.h * p.n; // leaf index + WOTS+ sig + auth path
}

/** Serialized public key size in bytes. */
function publicKeySize(p) {
  return 4 + 2 * p.n; // version/n/w/h header + pkSeed + root
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

const DOM = { PRF_SK: 0x01, CHAIN: 0x02, LEAF: 0x03, NODE: 0x04, MSG: 0x05 };
const IN = new Uint8Array(4096);   // input assembly scratch
const HASH_OUT = new Uint8Array(32);

/** H(domain || parts...) truncated to p.n bytes; writes into out, returns out. */
function H(p, domain, parts, out) {
  let off = 0;
  IN[off++] = domain;
  for (const part of parts) { IN.set(part, off); off += part.length; }
  sha256Into(IN, off, HASH_OUT);
  out.set(HASH_OUT.subarray(0, p.n));
  return out;
}

function u16(x) { return new Uint8Array([(x >>> 8) & 0xff, x & 0xff]); }

function wotsSecret(p, skSeed, leaf, elem, out) {
  return H(p, DOM.PRF_SK, [skSeed, u16(leaf), new Uint8Array([elem])], out);
}

/** Advance hash chain `steps` times starting at step `from`. In-place on value. */
function chain(p, pkSeed, leaf, elem, value, from, steps) {
  const tmp = new Uint8Array(p.n);
  for (let s = 0; s < steps; s++) {
    H(p, DOM.CHAIN,
      [pkSeed, u16(leaf), new Uint8Array([elem, from + s]), value], tmp);
    value.set(tmp);
  }
  return value;
}

function messageDigits(p, msg) {
  const digest = H(p, DOM.MSG, [msg], new Uint8Array(p.n));
  const digits = new Array(p.len);
  const logW = Math.log2(p.w);
  let bits = 0, bitCount = 0, di = 0;
  for (let i = 0; i < digest.length && di < p.len1; i++) {
    bits = (bits << 8) | digest[i];
    bitCount += 8;
    while (bitCount >= logW && di < p.len1) {
      bitCount -= logW;
      digits[di++] = (bits >>> bitCount) & (p.w - 1);
    }
  }
  let checksum = 0;
  for (let j = 0; j < p.len1; j++) checksum += (p.w - 1) - digits[j];
  for (let k = p.len2 - 1; k >= 0; k--) {
    digits[p.len1 + k] = checksum & (p.w - 1);
    checksum = Math.floor(checksum / p.w);
  }
  return digits;
}

function leafNode(p, skSeed, pkSeed, leaf) {
  const pkElems = [];
  for (let i = 0; i < p.len; i++) {
    const v = wotsSecret(p, skSeed, leaf, i, new Uint8Array(p.n));
    chain(p, pkSeed, leaf, i, v, 0, p.w - 1);
    pkElems.push(v);
  }
  return H(p, DOM.LEAF, pkElems, new Uint8Array(p.n));
}

function randomBytes(n) {
  const b = new Uint8Array(n);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(b);
    return b;
  }
  throw new Error('No secure RNG available (crypto.getRandomValues missing)');
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Generate a keypair. Deterministic if `seed` (Uint8Array of 2n bytes) given.
 * The returned keypair is STATEFUL: sign() consumes one-time leaves.
 * @returns {{params, skSeed, pkSeed, root, levels, index, maxIndex}}
 */
function keygen(params = PARAMS.demo, seed) {
  const p = params.len ? params : createParams(params);
  seed = seed || randomBytes(2 * p.n);
  if (seed.length !== 2 * p.n) throw new Error(`seed must be ${2 * p.n} bytes`);
  const skSeed = seed.slice(0, p.n);
  const pkSeed = seed.slice(p.n, 2 * p.n);

  const levels = [];
  let cur = new Array(p.leaves);
  for (let i = 0; i < p.leaves; i++) cur[i] = leafNode(p, skSeed, pkSeed, i);
  levels.push(cur);
  while (cur.length > 1) {
    const next = new Array(cur.length / 2);
    for (let j = 0; j < next.length; j++) {
      next[j] = H(p, DOM.NODE, [cur[2 * j], cur[2 * j + 1]], new Uint8Array(p.n));
    }
    levels.push(next);
    cur = next;
  }
  return { params: p, skSeed, pkSeed, root: cur[0], levels, index: 0, maxIndex: p.leaves };
}

/** Extract the public key {params, pkSeed, root} from a keypair. */
function publicKey(kp) {
  return { params: kp.params, pkSeed: kp.pkSeed, root: kp.root };
}

/**
 * Sign a message (Uint8Array). Advances the one-time leaf index BEFORE
 * signing so a crash cannot reuse the leaf. Throws when the tree is
 * exhausted — rekey, never reuse.
 * @returns {Uint8Array} signature of signatureSize(params) bytes
 */
function sign(kp, msg) {
  const p = kp.params;
  if (kp.index >= kp.maxIndex) {
    throw new Error(
      `XMSS key exhausted: all ${kp.maxIndex} one-time leaves used. ` +
      'Generate a new keypair — reusing a leaf can leak the key.');
  }
  const leaf = kp.index;
  kp.index += 1;

  const digits = messageDigits(p, msg);
  const sig = new Uint8Array(signatureSize(p));
  sig[0] = (leaf >>> 24) & 0xff; sig[1] = (leaf >>> 16) & 0xff;
  sig[2] = (leaf >>> 8) & 0xff; sig[3] = leaf & 0xff;
  let off = 4;
  for (let i = 0; i < p.len; i++) {
    const v = wotsSecret(p, kp.skSeed, leaf, i, new Uint8Array(p.n));
    chain(p, kp.pkSeed, leaf, i, v, 0, digits[i]);
    sig.set(v, off); off += p.n;
  }
  let idx = leaf;
  for (let lvl = 0; lvl < p.h; lvl++) {
    sig.set(kp.levels[lvl][idx ^ 1], off); off += p.n;
    idx >>= 1;
  }
  return sig;
}

/** Verify a signature. Returns true/false; never throws on bad input. */
function verify(pk, msg, sig) {
  try {
    const p = pk.params;
    if (!sig || sig.length !== signatureSize(p)) return false;
    const leaf = ((sig[0] << 24) | (sig[1] << 16) | (sig[2] << 8) | sig[3]) >>> 0;
    if (leaf >= p.leaves) return false;

    const digits = messageDigits(p, msg);
    let off = 4;
    const pkElems = [];
    for (let i = 0; i < p.len; i++) {
      const v = sig.slice(off, off + p.n); off += p.n;
      chain(p, pk.pkSeed, leaf, i, v, digits[i], (p.w - 1) - digits[i]);
      pkElems.push(v);
    }
    let node = H(p, DOM.LEAF, pkElems, new Uint8Array(p.n));
    let idx = leaf;
    for (let lvl = 0; lvl < p.h; lvl++) {
      const sibling = sig.slice(off, off + p.n); off += p.n;
      node = (idx % 2 === 0)
        ? H(p, DOM.NODE, [node, sibling], new Uint8Array(p.n))
        : H(p, DOM.NODE, [sibling, node], new Uint8Array(p.n));
      idx >>= 1;
    }
    let diff = 0;
    for (let k = 0; k < p.n; k++) diff |= node[k] ^ pk.root[k];
    return diff === 0;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Serialization & state persistence
// ---------------------------------------------------------------------------

const VERSION = 1;

function header(p) { return new Uint8Array([VERSION, p.n, p.w, p.h]); }
function parseHeader(bytes) {
  if (!bytes || bytes.length < 4 || bytes[0] !== VERSION) {
    throw new Error('Invalid pqrun-xmss serialization (bad version/header)');
  }
  return createParams({ n: bytes[1], w: bytes[2], h: bytes[3] });
}

/** Serialize a public key to bytes (publicKeySize(params) bytes). */
function serializePublicKey(pk) {
  const out = new Uint8Array(publicKeySize(pk.params));
  out.set(header(pk.params), 0);
  out.set(pk.pkSeed, 4);
  out.set(pk.root, 4 + pk.params.n);
  return out;
}

/** Deserialize a public key. Throws on malformed input. */
function deserializePublicKey(bytes) {
  const p = parseHeader(bytes);
  if (bytes.length !== publicKeySize(p)) {
    throw new Error('Invalid public key length');
  }
  return {
    params: p,
    pkSeed: bytes.slice(4, 4 + p.n),
    root: bytes.slice(4 + p.n, 4 + 2 * p.n)
  };
}

/**
 * Export full signing state (seed + next leaf index) for persistence.
 * WARNING: the exported bytes contain the secret seed. Store them like a
 * private key. After every sign(), re-export and persist BEFORE releasing
 * the signature, or a restore could reuse a leaf.
 */
function exportState(kp) {
  const p = kp.params;
  const out = new Uint8Array(4 + 2 * p.n + 4);
  out.set(header(p), 0);
  out.set(kp.skSeed, 4);
  out.set(kp.pkSeed, 4 + p.n);
  const idx = kp.index;
  out[4 + 2 * p.n] = (idx >>> 24) & 0xff;
  out[4 + 2 * p.n + 1] = (idx >>> 16) & 0xff;
  out[4 + 2 * p.n + 2] = (idx >>> 8) & 0xff;
  out[4 + 2 * p.n + 3] = idx & 0xff;
  return out;
}

/**
 * Import signing state exported by exportState(). Rebuilds the Merkle tree
 * from the seed (same cost as keygen) and restores the leaf index.
 * Pass { minIndex } to hard-fail if the state is older than expected —
 * a guard against restoring a stale backup and reusing leaves.
 */
function importState(bytes, opts = {}) {
  const p = parseHeader(bytes);
  if (bytes.length !== 4 + 2 * p.n + 4) throw new Error('Invalid state length');
  const seed = bytes.slice(4, 4 + 2 * p.n);
  const o = 4 + 2 * p.n;
  const index = ((bytes[o] << 24) | (bytes[o + 1] << 16) |
                 (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  if (index > p.leaves) throw new Error('Invalid state: index beyond tree size');
  if (opts.minIndex !== undefined && index < opts.minIndex) {
    throw new Error(
      `Refusing stale XMSS state: index ${index} < expected minimum ` +
      `${opts.minIndex}. Restoring it would reuse one-time leaves.`);
  }
  const kp = keygen(p, seed);
  kp.index = index;
  return kp;
}

global.PQRunXMSS = { sha256, createParams, PARAMS, signatureSize, publicKeySize, keygen, publicKey, sign, verify, serializePublicKey, deserializePublicKey, exportState, importState };
})(typeof window !== "undefined" ? window : globalThis);
