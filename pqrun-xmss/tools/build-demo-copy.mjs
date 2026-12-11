// Generates the browser-global copy of the library used by the PQRun demo,
// so the demo runs EXACTLY the library code (mechanical transform only:
// strip ESM `export` keywords, attach the public API to window.PQRunXMSS).
// Run from pqrun-xmss/:  node tools/build-demo-copy.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', 'index.js'), 'utf8');

const api = ['sha256', 'createParams', 'PARAMS', 'signatureSize', 'publicKeySize',
  'keygen', 'publicKey', 'sign', 'verify', 'serializePublicKey',
  'deserializePublicKey', 'exportState', 'importState'];

let out = src.replace(/^export\s+/gm, '');
if (/^export\s/m.test(out) || /\bimport\s/.test(out)) {
  throw new Error('Unexpected module syntax remains after transform');
}
out = '/* GENERATED from pqrun-xmss/index.js by tools/build-demo-copy.mjs — do not edit.\n' +
      '   This is the exact library code, wrapped for browser-global use. */\n' +
      '(function (global) {\n' +
      out +
      '\nglobal.PQRunXMSS = { ' + api.join(', ') + ' };\n' +
      '})(typeof window !== "undefined" ? window : globalThis);\n';

const dest = join(here, '..', '..', 'demo', 'js', 'xmss.js');
writeFileSync(dest, out);
console.log('wrote ' + dest + ' (' + out.length + ' bytes)');
