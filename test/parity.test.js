// The port must give the same numbers as the original ds4-tester-v2.js, on simulated and on random data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Recording } from '../js/recording.js';
import * as A from '../js/analysis.js';
import { simulate, CASES } from './simulate.js';

const source = fs.readFileSync(new URL('./reference/ds4-tester-v2.js', import.meta.url), 'utf8');
function v2(rec) {
  const ctx = { window: {}, document: { body: { innerText: '' } }, navigator: { hid: { getDevices: async () => [] } }, setInterval: () => 0, clearInterval() {}, performance };
  vm.runInNewContext(source, ctx);
  const S = ctx.window.__ds4;
  assert.ok(rec.n <= S.N, 'the reference holds 120000 samples');
  for (const f of ['t', 'v', 'b', 'tp']) S[f].set(rec[f].subarray(0, rec.n * (f === 't' ? 1 : f === 'v' ? 4 : f === 'b' ? 5 : 3)));
  S.i = rec.n;
  return S;
}
// The windows v2 looked for rest jitter in. The port picks its windows differently; the numbers within them must agree.
function v2RestWindows(rec, [from, to], off) {
  const near = j => Math.hypot(A.nv(rec.v[j * 4 + off]), A.nv(rec.v[j * 4 + off + 1])) < 0.25, out = [];
  for (let k = from; k < to;) { while (k < to && !near(k)) k++; const a = k; while (k < to && near(k)) k++; if (k - a >= 400) out.push([a + 75, k - 75]); }
  return out;
}
const plain = x => JSON.parse(JSON.stringify(x)); // drops the vm realm's prototypes

function compare(rec) {
  const S = v2(rec), idx = S.session(), all = A.lastSession(rec);
  assert.deepEqual([idx[0], idx.length], [all[0], all[1] - all[0]], 'session range');
  for (const [off, mask] of [[0, 0x40], [2, 0x80]]) {
    const o = plain(S.stick(idx, off, mask)), seg = [all];
    const rest = A.jitterCheck(rec, v2RestWindows(rec, all, off), off, mask), land = A.landingCheck(rec, seg, off), tw = A.twitchCheck(rec, seg, off), ci = A.circleCheck(rec, seg, off), cl = A.clickCheck(rec, seg, mask);
    assert.deepEqual([rest.sec, rest.big], [o.restSec, o.restSpikeRate], 'rest'); assert.ok(rest.rate >= rest.big);
    if (!rest.median && rest.sec >= 10) { assert.equal(rest.range, o.restP90, 'rest range'); if (rest.rate === rest.big && rest.rate <= 1) assert.equal(rest.v, o.restV, 'rest'); } // on purpose, the port uses the median below 20 slices, needs 10 s, counts spikes from 3 counts on and fails above 1 per s
    assert.deepEqual(plain([land.v, land.pushes, land.land, land.worst, land.mean, land.spread, land.offset]), plain([o.landV, o.pushes, o.land, o.worst, o.mean, o.spread, o.offset]), 'landing');
    assert.deepEqual([tw.v, tw.sec, tw.spikes, tw.rate, tw.dirs], [o.twitchV, o.pushedSec, o.spikes, o.spikeRate, o.spikeDirs], 'twitch');
    assert.equal(ci.v, o.circV, 'circle');
    if (ci.v !== 'INSUFFICIENT') assert.deepEqual([ci.shape, ci.short.map(q => q.deg + 'deg ' + q.r.toFixed(2))], [o.shape, o.short], 'reach');
    const oc = plain(S.clicks(idx, mask));
    assert.deepEqual([cl.v, cl.real, cl.chatter, cl.holds.map(h => h.toFixed(0))], [oc.v, oc.real, oc.chatter, oc.holds], 'clicks');
  }
  const b = A.buttonCheck(rec, all), ob = plain(S.buttons(idx));
  assert.deepEqual([b.count, b.missing], [ob.cnt, ob.missing], 'buttons');
  for (const o of [3, 4]) {
    const x = A.triggerCheck(rec, all, o), y = plain(S.trigger(idx, o));
    assert.deepEqual([x.v, x.max, x.peaks.length, x.clean, x.stuck], [y.v.split(' ')[0], y.max, y.presses, y.cleanWin, y.stuckWin], 'trigger');
  }
  const x = A.touchCheck(rec, all), y = plain(S.touch(idx));
  assert.deepEqual([x.v, x.touches, x.two], [y.v, y.touches, y.two], 'touch');
  if (x.touches) assert.deepEqual([x.x, x.y], [y.x, y.y], 'touch range');
}

for (const [name, [opts]] of Object.entries(CASES)) test('same numbers as v2: ' + name, () => compare(simulate(opts)));

// Random walks with spikes, pushes, button noise, trigger levels, touches and gaps: reaches branches the cases do not.
const mulberry = s => () => { s = (s + 0x6d2b79f5) | 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
function random(seed) {
  const r = mulberry(seed), rec = new Recording(), c = v => Math.max(0, Math.min(255, Math.round(v)));
  const pos = [128, 128, 128, 128], target = [128, 128, 128, 128], level = [1, 4, 12][seed % 3], wobble = [1, 4, 12][(seed >> 1) % 3], spiky = [0.0003, 0.003, 0.02][seed % 3]; let t = 0, b = [8, 0, 0, 0, 0], tp = [0, 0, 0];
  for (let k = 0; k < 20000; k++) {
    if (r() < [0.004, 0.0008][seed % 2]) for (const s of [0, 2]) { const a = r() * 2 * Math.PI, m = r() < 0.5 ? 0 : 60 + r() * 80; target[s] = 128 + Math.cos(a) * m + (r() - 0.5) * wobble; target[s + 1] = 128 + Math.sin(a) * m + (r() - 0.5) * wobble; }
    for (let i = 0; i < 4; i++) pos[i] += (target[i] - pos[i]) * 0.15;
    if (r() < 0.01) b = [Math.floor(r() * 256), r() < 0.8 ? 0 : Math.floor(r() * 256), Math.floor(r() * 4), b[3], b[4]];
    if (r() < 0.003) { b = [...b]; b[3] = [0, 0, 7, 40, 255][Math.floor(r() * 5)]; b[4] = [0, 0, 3, 230, 255][Math.floor(r() * 5)]; }
    if (r() < 0.01) tp = [Math.floor(r() * 4), Math.floor(r() * 1920), Math.floor(r() * 943)];
    rec.push(t, { v: pos.map(p => c(p + (r() < spiky ? (r() - 0.5) * (level + 2) * 8 : (r() - 0.5) * level * 0.5))), b, tp });
    t += r() < 0.00005 ? 1500 : 4;
  }
  return rec;
}
test('same numbers as v2: 30 random recordings', () => { for (let seed = 1; seed <= 30; seed++) compare(random(seed)); });

test('the random recordings reach every kind of verdict', () => {
  const seen = {}; const add = (c, v) => (seen[c] ??= new Set()).add(v);
  for (let seed = 1; seed <= 30; seed++) {
    const a = A.analyze(random(seed)); if (a.error) continue;
    for (const s of [a.left, a.right]) for (const c in s.checks) add(c, s.checks[c].v);
    add('trigger', a.l2.v); add('trigger', a.r2.v); add('touch', a.touch.v);
  }
  for (const [c, n] of Object.entries({ rest: 3, landing: 2, twitch: 2, circle: 2, click: 2, trigger: 2, touch: 1 })) assert.ok(seen[c].size >= n, `${c}: ${[...seen[c]]}`);
});
