/**
 * pqrun-xmss — XMSS-family hash-based signatures (experimental, unaudited).
 * See README.md for security notes. State reuse is catastrophic: persist
 * the advanced index after every sign() before releasing the signature.
 */

export interface XmssParams {
  /** Hash bytes used (16..32). */
  readonly n: number;
  /** Winternitz parameter (4 | 16 | 256). */
  readonly w: number;
  /** Merkle tree height (1..16). Key signs at most 2^h messages. */
  readonly h: number;
  readonly len1: number;
  readonly len2: number;
  readonly len: number;
  readonly leaves: number;
}

export interface XmssKeypair {
  readonly params: XmssParams;
  readonly skSeed: Uint8Array;
  readonly pkSeed: Uint8Array;
  readonly root: Uint8Array;
  readonly levels: Uint8Array[][];
  /** Next one-time leaf index. Advances on every sign(). */
  index: number;
  readonly maxIndex: number;
}

export interface XmssPublicKey {
  readonly params: XmssParams;
  readonly pkSeed: Uint8Array;
  readonly root: Uint8Array;
}

export declare const PARAMS: Readonly<{
  /** Demo-tuned: n=24, w=16, h=7 — 128 signatures per key. */
  demo: XmssParams;
  /** XMSS-SHA2_10_256 dimensions: n=32, w=16, h=10 — 1024 signatures per key. */
  production: XmssParams;
}>;

export declare function createParams(opts?: {
  n?: number;
  w?: number;
  h?: number;
}): XmssParams;

/** Generate a keypair. Deterministic if seed (2n bytes) is given. */
export declare function keygen(params?: XmssParams, seed?: Uint8Array): XmssKeypair;

export declare function publicKey(kp: XmssKeypair): XmssPublicKey;

/**
 * Sign a message. Stateful: consumes one one-time leaf and advances the
 * index before signing. Throws when the tree is exhausted.
 */
export declare function sign(kp: XmssKeypair, msg: Uint8Array): Uint8Array;

/** Verify a signature. Returns false (never throws) on bad input. */
export declare function verify(
  pk: XmssPublicKey,
  msg: Uint8Array,
  sig: Uint8Array
): boolean;

export declare function signatureSize(params: XmssParams): number;
export declare function publicKeySize(params: XmssParams): number;

export declare function serializePublicKey(pk: XmssPublicKey): Uint8Array;
export declare function deserializePublicKey(bytes: Uint8Array): XmssPublicKey;

/**
 * Export signing state (secret seed + next leaf index) for persistence.
 * Contains secret material — store like a private key.
 */
export declare function exportState(kp: XmssKeypair): Uint8Array;

/**
 * Import state from exportState(). Pass minIndex to hard-fail on stale
 * state that would reuse one-time leaves.
 */
export declare function importState(
  bytes: Uint8Array,
  opts?: { minIndex?: number }
): XmssKeypair;

/** Synchronous SHA-256 (FIPS 180-4). */
export declare function sha256(msg: Uint8Array): Uint8Array;
