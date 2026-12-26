/* Headless tests for Mount Fund Defense.
   Loads the game's <script> in a Node vm with DOM/canvas/audio stubs,
   then drives the real wave functions to cover the auto-start default
   and the between-wave countdown.
   Run: node test-headless.js   (exit 0 = all pass) */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const m = html.match(/<script>([\s\S]*)<\/script>/);
if (!m) { console.error('FAIL: no <script> block found'); process.exit(1); }
const SRC = m[1];

/* ---------------- stubs ---------------- */
function makeCtx(canvas) {
  const t = {
    canvas,
    measureText: () => ({ width: 10 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  return new Proxy(t, {
    get(o, k) { if (k in o) return o[k]; return function () {}; },
    set(o, k, v) { o[k] = v; return true; },
  });
}
function makeEl(id) {
  const el = {
    id, style: {}, textContent: '', innerHTML: '', width: 768, height: 480,
    checked: false, disabled: false, children: [],
    _cls: new Set(),
    _listeners: {},
    classList: {
      add: c => el._cls.add(c),
      remove: c => el._cls.delete(c),
      toggle: (c, f) => { if (f === undefined) f = !el._cls.has(c); f ? el._cls.add(c) : el._cls.delete(c); },
      contains: c => el._cls.has(c),
    },
    addEventListener: (ev, fn) => { (el._listeners[ev] = el._listeners[ev] || []).push(fn); },
    appendChild: c => { el.children.push(c); c.parentNode = el; return c; },
    removeChild: c => { el.children = el.children.filter(x => x !== c); return c; },
    getContext: () => el._ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 768, height: 480 }),
  };
  el._ctx = makeCtx(el);
  return el;
}
function makeGame(src) {
  const els = {};
  const sandbox = {
    console, Math, JSON, setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: {},
    performance: { now: () => 0 },
    Blob: class { constructor() {} },
    fetch: () => Promise.resolve({ json: () => Promise.resolve({}), text: () => Promise.resolve('') }),
    localStorage: { _d: {}, getItem(k) { return this._d[k] ?? null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; } },
    requestAnimationFrame: () => 0,   /* tests drive update() manually */
    addEventListener: () => {},
    document: {
      hidden: false,
      body: makeEl('body'),
      getElementById: id => (els[id] = els[id] || makeEl(id)),
      addEventListener: () => {},
      createElement: () => makeEl('anon'),
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'game-script.js' });
  const run = expr => vm.runInContext(expr, sandbox);
  return { els, run };
}

/* ---------------- tiny assert kit ---------------- */
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ FAIL: ' + name); }
}
/* Start wave 1 through the real button, then empty the field so the
   next update() tick runs the real waveCleared() path. */
function clearCurrentWave(G) {
  G.run('spawnQueue = []; enemies = [];');
  G.run('update(0.016)');
}
function stepSeconds(G, secs) {
  let t = 0;
  while (t < secs) { G.run('update(0.05)'); t += 0.05; }
}

/* ---------------- 1. auto-start defaults on ---------------- */
console.log('auto-start default:');
ok(/<input type="checkbox" id="autoChk" checked>/.test(html), 'auto-start checkbox ships checked in the markup');
let G = makeGame(SRC);
G.run('resetGame()');
ok(G.els.autoChk.checked === true, 'resetGame leaves auto-start on');
ok(G.run('gameState') === 'playing', 'game is playing after reset');

/* ---------------- 2. countdown starts the next wave without a click ---------------- */
console.log('countdown wave start:');
G.els.waveBtn.onclick();
ok(G.run('wave') === 1 && G.run('waveActive') === true, 'button starts wave 1');
clearCurrentWave(G);
ok(G.run('waveActive') === false, 'wave 1 cleared');
ok(G.run('autoTimer') === 5, 'countdown armed at 5s (got ' + G.run('autoTimer') + ')');
G.run('update(0.1)');
ok(/Wave 2 in 5/.test(G.els.waveBtn.textContent), 'countdown visible on the wave button ("' + G.els.waveBtn.textContent + '")');
ok(/starts in 5/.test(G.els.msg.textContent), 'countdown announced in the message line');
G.run('update(1)');
ok(/Wave 2 in 4/.test(G.els.waveBtn.textContent), 'countdown ticks down ("' + G.els.waveBtn.textContent + '")');
stepSeconds(G, 4.5);
ok(G.run('wave') === 2 && G.run('waveActive') === true, 'wave 2 started on its own when the countdown hit zero');
ok(G.run('autoTimer') === 0, 'countdown consumed after firing');

/* ---------------- 3. manual button skips the countdown ---------------- */
console.log('manual start during countdown:');
G = makeGame(SRC);
G.run('resetGame()');
G.els.waveBtn.onclick();
clearCurrentWave(G);
stepSeconds(G, 1);
ok(G.run('autoTimer') > 0 && G.run('wave') === 1, 'countdown running, wave 2 not started yet');
G.els.waveBtn.onclick();
ok(G.run('wave') === 2 && G.run('waveActive') === true, 'clicking start during the countdown starts wave 2 immediately');
ok(G.run('autoTimer') === 0, 'manual start cancels the countdown');

/* ---------------- 4. toggle off restores click-only waves ---------------- */
console.log('auto-start off:');
G = makeGame(SRC);
G.run('resetGame()');
G.els.autoChk.checked = false;
G.els.waveBtn.onclick();
clearCurrentWave(G);
ok(G.run('autoTimer') === 0, 'no countdown armed with auto-start off');
stepSeconds(G, 6);
ok(G.run('wave') === 1 && G.run('waveActive') === false, 'wave 2 waits for a click with auto-start off');

/* ---------------- summary ---------------- */
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
