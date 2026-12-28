// The two rest checks and the trigger presses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Recording } from '../js/recording.js';
import { analyze, quietWindows, positionCheck, jitterCheck } from '../js/analysis.js';
import { reportText } from '../js/report.js';
import { marker } from '../js/steps.js';
import { rng } from './simulate.js';

const STILL = [0, 0];
function push(rec, v, code = 0, b = [8, 0, 0, 0, 0]) { rec.push(rec.n * 4, { v: [...v, 128, 128], b, tp: [0, 0, 0] }, code && marker(code, 0)); }
// parts: [seconds, step code, left stick counts from centre]. In the left stick's own steps it is held at the edge.
function record(parts, rec = new Recording()) {
  for (const [sec, code, [x, y] = STILL] of parts) for (let k = 0; k < sec * 250; k++) push(rec, [2, 4, 6].includes(code) ? [255, 128] : [128 + x, 128 + y], code);
  return rec;
}
function flicks(rec, [x, y]) { // 8 directions, all landing at x, y
  for (let d = 0; d < 8; d++) { const a = d * Math.PI / 4; for (let k = 0; k < 60; k++) push(rec, [Math.round(128 + 127 * Math.cos(a)), Math.round(128 + 127 * Math.sin(a))], 2); for (let k = 0; k < 260; k++) push(rec, [128 + x, 128 + y], 2); }
  return rec;
}
const windows = rec => quietWindows(rec, [0, rec.n], 'left', 0);
const left = rec => analyze(rec).left;
// Rests of 9 s at each position, with an own step in between.
const rests = (...at) => record(at.flatMap(p => [[9, 3, p], [1, 4]]));

test('windows leave out own steps and the first second', () => {
  const w = windows(record([[5, 1], [10, 2], [10, 3, [5, -3]], [10, 4], [10, 10]]));
  assert.deepEqual(w.map(q => [q.from, q.to, q.sec, q.step]), [[250, 1250, 4, 'A'], [4000, 6250, 9, 'B-right'], [9000, 11250, 9, 'F-buttons']]);
  assert.deepEqual([w[1].x, w[1].y], [5 / 127, -3 / 127]);
});
test('less than 2 s is not a window', () => assert.equal(windows(record([[1.9, 1], [1, 2]])).length, 0));
test('a thumb brushing the stick splits the window, and the moving part is dropped', () => {
  const rec = record([[10, 10]]); for (let k = 1200; k < 1300; k++) rec.v[k * 4] = 145;
  const w = windows(rec); assert.equal(w.length, 2); assert.ok(w[0].to < 1200 && w[1].from > 1300); assert.deepEqual(w.map(q => q.x), [0, 0]);
});
test('a movement of 8 counts or less does not split', () => { const rec = record([[10, 10]]); for (let k = 1200; k < 1300; k++) rec.v[k * 4] = 136; assert.equal(windows(rec).length, 1); });
test('the spikes of a bad wiper are not movement', () => {
  const rec = record([[40, 10]]), r = rng(4); for (let k = 0; k < rec.n; k++) rec.v[k * 4] += Math.round((r() - 0.5) * 30);
  const w = windows(rec); assert.equal(w.length, 1); assert.equal(jitterCheck(rec, w.map(q => [q.from, q.to]), 0, 0x40).v, 'FAIL');
});

const position = (...at) => { const p = positionCheck(windows(rests(...at))); return [p.v, !!p.worn]; };
test('rest position verdicts', () => {
  assert.deepEqual(position([2, 0], [-2, 1], [0, 2]), ['OK', false]);              // within 0.02
  assert.deepEqual(position([6, 0], [6, 0], [2, 0]), ['OK', false]);               // worst 0.047, spread 0.031
  assert.deepEqual(position([3, 0], [-3, 0], [0, 0]), ['BORDERLINE', false]);      // spread 0.047
  assert.deepEqual(position([6, 0], [-5, 0], [0, 0]), ['FAIL', true]);             // spread 0.087, each within 0.05
  assert.deepEqual(position([0, 14], [0, 13], [0, 14]), ['CALIBRATE', false]);     // 0.110 from centre, always there
  assert.deepEqual(position([-11, -8], [-11, -7], [-10, -8]), ['CALIBRATE', false]);
  assert.deepEqual(position([-18, 18], [-18, 17], [-17, 18]), ['CALIBRATE', false]); // 0.142 on both axes, as #4 session 8
  assert.deepEqual(position([14, 0], [9, 0], [14, 0]), ['FAIL', false]);           // 0.110 from centre, spread 0.039
  assert.deepEqual(position([-11, 0], [-6, 0], [-8, 0]), ['BORDERLINE', false]);   // off centre, spread 0.039
});
test('rest position needs 3 windows and 20 s', () => {
  assert.equal(positionCheck(windows(rests(STILL, STILL))).v, 'INSUFFICIENT');
  assert.equal(positionCheck(windows(record([[5, 3], [1, 4], [5, 3], [1, 4], [5, 3]]))).v, 'INSUFFICIENT');
  const a = analyze(rests(STILL, STILL)); assert.ok(a.redo.includes('A') && a.redo.includes('B-left'));
});

const enough = p => [[9, 3, p], [1, 4], [9, 5, p], [1, 6], [9, 10, p]];
const other = s => Object.entries(s.checks).filter(([c]) => ['position', 'landing'].includes(c)).map(([, r]) => r.v);
test('CALIBRATE THEN RETEST only when rest and landings agree', () => {
  const off = [-11, -8], verdict = (rest, land) => { const s = left(flicks(record(enough(rest)), land)); return [...other(s), s.verdict]; };
  assert.deepEqual(verdict(off, off), ['CALIBRATE', 'CALIBRATE', 'CALIBRATE THEN RETEST']);
  assert.deepEqual(verdict(off, STILL), ['CALIBRATE', 'OK', 'BORDERLINE']);
  assert.deepEqual(verdict(off, [11, 8]), ['CALIBRATE', 'CALIBRATE', 'BORDERLINE']); // two different places
  assert.deepEqual(verdict(off, [-11, -8]).at(-1), 'CALIBRATE THEN RETEST');
});
test('worn centring beats an offset in the landings', () => {
  const s = left(flicks(rests([-11, -8], [2, 0], [-11, -8]), [-11, -8])); assert.deepEqual([...other(s), s.verdict], ['FAIL', 'CALIBRATE', 'REPLACE']);
});

const jitter = rec => jitterCheck(rec, [[0, rec.n]], 0, 0x40);
test('jitter: median below 20 slices, 90th percentile from 20 on, 10 s at least', () => {
  const bad = sec => { const rec = record([[sec, 0]]); for (let s = 0; s < 5; s++) rec.v[(s * 125 + 40) * 4] = 138; return jitter(rec); };
  const a = bad(9.5), b = bad(11); assert.deepEqual([a.slices, a.median, a.range], [19, true, 0]); assert.deepEqual([b.slices, b.median, b.range, b.v], [22, false, 10, 'FAIL']);
  assert.equal(a.v, 'INSUFFICIENT');
});
test('jitter: 500 ms around own clicks does not count, also when the click is just before the window', () => {
  const rec = record([[15, 0]]); for (let k = 990; k < 1000; k++) rec.b[k * 5 + 1] = 0x40; for (let k = 1010; k < 1100; k += 4) rec.v[k * 4] = 140;
  const r = jitterCheck(rec, [[1000, rec.n]], 0, 0x40); assert.deepEqual([r.rate, r.range], [0, 0]); assert.ok(jitterCheck(rec, [[1000, rec.n]], 0, 0x80).rate > 0);
});

function presses(...peaks) {
  const rec = new Recording(); const p = (x, code) => push(rec, [128, 128], code, [8, 0, 0, 0, x]);
  for (const [i, k] of peaks.entries()) for (const x of [0, 90, k, k - 5, 60, 0]) for (let n = 0; n < 20; n++) p(x, i < 2 ? 10 : 11);
  for (let n = 0; n < 750; n++) p(0, 12);
  return analyze(rec);
}
test('triggers list every press and fail only when none reaches 250', () => {
  const some = presses(213, 221, 250, 254, 244), none = presses(213, 221, 249), all = presses(255, 250, 255);
  assert.deepEqual(some.r2.peaks, [213, 221, 250, 254, 244]); assert.match(reportText(some), /R2: OK \| presses 213 221 250 254 244 \(press force varies\) \| back to 0 for 3\.1 s/);
  assert.equal(none.r2.v, 'FAIL'); assert.equal(none.r2.varies, false); assert.equal(all.r2.v, 'OK'); assert.doesNotMatch(reportText(all), /varies/);
});

// A whole session that rests and lands at one place, with step A.
const session = (at, land = at) => flicks(record([[5, 1, at], ...enough(at)]), land);
test('a steady stick far off centre is CALIBRATE up to 0.30, then the module is not seated', () => {
  for (const at of [[-18, 18], [35, 0], [38, 0], [-30, 30]]) {
    const a = analyze(session(at)), c = a.left.checks, text = reportText(a, {}, true);
    assert.deepEqual([...other(a.left), a.left.verdict], ['CALIBRATE', 'CALIBRATE', 'CALIBRATE THEN RETEST'], text);
    assert.equal(c.landing.land.length, 8); assert.ok(c.landing.spread <= 0.01); assert.ok(Math.abs(c.landing.mean[0] - at[0] / 127) < 0.001);
  }
  const a = analyze(session([39, 0])); assert.equal(a.left.verdict, 'REPLACE'); assert.match(reportText(a), /check the module is seated/); // 0.307
});
test('far off centre and not steady fails', () => {
  const rec = session([38, 0]); for (let k = 0; k < 1250; k += 50) rec.v[k * 4] += 4;
  assert.equal(analyze(rec).left.checks.position.v, 'FAIL');
});
test('steady in step A, but at rest elsewhere later: worn', () => {
  const s = left(flicks(record([[5, 1, [38, 0]], ...enough(STILL)]), STILL)); assert.deepEqual([s.checks.position.v, s.checks.position.worn], ['FAIL', true]);
});
