/* Headless proof: runs the exact browser devnet flow code against Solana
 * devnet. Usage: node test/devnet-flow.js
 * Prints the proof object as JSON. DEVNET ONLY. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const demo = join(here, '..');
import { createRequire } from 'node:module';
globalThis.nacl = createRequire(import.meta.url)(join(demo, 'js/vendor/nacl.min.js'));
for (const f of ['js/xmss.js', 'js/devnet.js']) {
  eval(readFileSync(join(demo, f), 'utf8'));
}

const proof = await globalThis.PQDevnet.runFlow({
  rpc: process.env.PQRUN_RPC || undefined,
  faucetUrl: process.env.PQRUN_FAUCET_URL || undefined,
  label: process.env.PQRUN_LABEL || undefined,
  cluster: process.env.PQRUN_CLUSTER || undefined,
  log: (step, detail, link) =>
    console.log(`[${step}] ${detail}${link ? ' ' + link : ''}`),
});
console.log('\nPROOF_JSON=' + JSON.stringify(proof, null, 2));
