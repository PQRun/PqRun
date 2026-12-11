// Headless smoke test for the PQRun demo app logic (no browser available
// in this VM). Stubs the DOM/canvas, loads the real xmss.js + app.js,
// pumps animation frames, clicks controls, and asserts state changes.
// Run: node test/smoke.js
'use strict';
const fs = require('fs');
const path = require('path');

function makeEl(id) {
  const el = {
    id, children: [], style: {}, dataset: {}, value: '0',
    textContent: '', innerHTML: '', className: '',
    _handlers: {}, _classes: new Set(),
    classList: {
      add: c => el._classes.add(c),
      remove: c => el._classes.delete(c),
      toggle: (c, force) => { force ? el._classes.add(c) : el._classes.delete(c); },
      contains: c => el._classes.has(c)
    },
    addEventListener: (ev, fn) => { el._handlers[ev] = fn; },
    appendChild: c => { el.children.push(c); return c; },
    insertBefore: c => { el.children.unshift(c); return c; },
    removeChild: c => { el.children = el.children.filter(x => x !== c); return c; },
    getBoundingClientRect: () => ({ width: 900, height: 560 }),
    getContext: () => ctxStub,
    parentElement: null
  };
  Object.defineProperty(el, 'firstChild', { get: () => el.children[0] || null });
  Object.defineProperty(el, 'lastChild', { get: () => el.children[el.children.length - 1] || null });
  return el;
}
const ctxStub = new Proxy({}, {
  get: (t, k) => (k in t ? t[k] : () => {}),
  set: (t, k, v) => { t[k] = v; return true; }
});

const elements = {};
global.document = {
  getElementById: id => (elements[id] = elements[id] || makeEl(id)),
  createElement: () => makeEl('li'),
  querySelectorAll: () => [],
  body: makeEl('body')
};
elements['mesh'] = makeEl('mesh');
elements['mesh'].parentElement = makeEl('wrap');
global.window = globalThis;
global.addEventListener = () => {};
global.devicePixelRatio = 1;
global.getComputedStyle = () => ({ getPropertyValue: () => 'monospace' });

let rafCb = null;
global.requestAnimationFrame = cb => { rafCb = cb; };

const demoDir = path.join(__dirname, '..');
eval(fs.readFileSync(path.join(demoDir, 'js/xmss.js'), 'utf8'));
eval(fs.readFileSync(path.join(demoDir, 'js/app.js'), 'utf8'));

function pumpFrames(n, startT) {
  let t = startT;
  for (let i = 0; i < n; i++) {
    t += 50;
    const cb = rafCb; rafCb = null;
    if (cb) cb(t);
  }
  return t;
}

(async () => {
  // wait for progressive keygen (100 keypairs, real XMSS)
  const t0 = Date.now();
  while (!elements['keygen-overlay']._classes.has('hidden')) {
    if (Date.now() - t0 > 30000) throw new Error('keygen overlay never hid');
    await new Promise(r => setTimeout(r, 200));
  }
  console.log('ok  keygen completed, overlay hidden in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');

  let t = pumpFrames(120, performance.now()); // ~6s of frames: several slots
  const verified = parseInt(elements['st-verified'].textContent.replace(/,/g, ''), 10);
  console.log('ok  XMSS signatures verified in-tab: ' + verified);
  if (!(verified > 100)) throw new Error('expected >100 verified signatures, got ' + verified);
  console.log('ok  slot stat: ' + elements['st-slot'].textContent +
    ', path: ' + elements['st-path'].textContent +
    ', finality: ' + elements['st-finality'].textContent + 'ms');
  console.log('ok  cert: ' + elements['cert-sigs'].textContent + ' = ' + elements['cert-bytes'].textContent);
  console.log('ok  crypto this slot: ' + elements['st-crypto'].textContent);

  // kill 30 -> still finalizes (70% >= 60 slow path)
  elements['btn-kill30']._handlers.click.call(elements['btn-kill30']);
  t = pumpFrames(80, t);
  console.log('ok  after kill-30: path=' + elements['st-path'].textContent +
    ' stake=' + elements['st-stake'].textContent + '%');

  // adversary 60% + dead 30% -> must stall
  const slider = elements['adv-slider'];
  slider.value = '60';
  slider._handlers.input.call(slider);
  slider._handlers.change.call(slider);
  t = pumpFrames(80, t);
  const stalled = !elements['stall-banner']._classes.has('hidden');
  console.log('ok  adversary 60% + killed 30: stall banner shown = ' + stalled +
    ' (path=' + elements['st-path'].textContent + ')');
  if (!stalled) throw new Error('chain should stall past 40% adversarial+offline');

  // revive + adversary 0 -> recovers
  slider.value = '0'; slider._handlers.input.call(slider); slider._handlers.change.call(slider);
  elements['btn-revive']._handlers.click.call(elements['btn-revive']);
  t = pumpFrames(80, t);
  console.log('ok  after revive: path=' + elements['st-path'].textContent +
    ' stake=' + elements['st-stake'].textContent + '%');

  // mode switches
  elements['mode-attack']._handlers.click.call(elements['mode-attack']);
  t = pumpFrames(200, t);
  console.log('ok  attack mode ran, title: ' + elements['stage-title'].textContent.slice(0, 60) + '...');
  elements['mode-alpenglow']._handlers.click.call(elements['mode-alpenglow']);
  t = pumpFrames(60, t);
  console.log('ok  alpenglow mode cert: ' + elements['cert-bytes'].textContent);

  console.log('\nSMOKE TEST PASSED');
})().catch(e => { console.error('SMOKE TEST FAILED:', e); process.exit(1); });
