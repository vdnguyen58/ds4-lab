// The rest check: which samples it uses, bumps, and where the stick rests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Recording } from '../js/recording.js';
import { analyze, quietSegments, restCheck, triggerCheck } from '../js/analysis.js';
import { reportText } from '../js/report.js';
import { marker } from '../js/steps.js';

// parts: [seconds, step code, left stick counts from centre, attempt]. The left stick is held at the edge in its own steps.
function record(parts) {
  const rec = new Recording(); let t = 0;
  for (const [sec, code, [x, y] = [0, 0], attempt = 0] of parts) for (let k = 0; k < sec * 250; k++) {
    const own = [2, 4, 6].includes(code); rec.push(t, { v: own ? [255, 128, 128, 128] : [128 + x, 128 + y, 128, 128], b: [8, 0, 0, 0, 0], tp: [0, 0, 0] }, code && marker(code, attempt)); t += 4;
  }
  return rec;
}
// Flicks to 8 directions that all land at [x, y].
function flicks(rec, code, [x, y]) {
  let t = rec.n * 4; const push = v => { rec.push(t, { v: [...v, 128, 128], b: [8, 0, 0, 0, 0], tp: [0, 0, 0] }, marker(code, 0)); t += 4; };
  for (let d = 0; d < 8; d++) { const a = d * Math.PI / 4; for (let k = 0; k < 60; k++) push([Math.round(128 + 127 * Math.cos(a)), Math.round(128 + 127 * Math.sin(a))]); for (let k = 0; k < 260; k++) push([128 + x, 128 + y]); }
  return rec;
}
const all = rec => [0, rec.n];

test('uses the time the stick was not tested, without the first second of step A', () => {
  const rec = record([[5, 1], [10, 2], [10, 3], [10, 4], [10, 5]]);
  assert.deepEqual(quietSegments(rec, all(rec), 'left'), [[250, 1250], [3750, 6250], [8750, 11250]]);
  assert.deepEqual(quietSegments(rec, all(rec), 'right'), [[250, 3750], [6250, 8750]]);
});
test('a disturbed step A is left out', () => {
  const rec = record([[5, 1], [5, 1, [0, 0], 1], [10, 3]]); rec.skipped.push(marker(1, 0));
  assert.deepEqual(quietSegments(rec, all(rec), 'left'), [[1500, 5000]]);
});
test('a free recording uses everything', () => { const rec = record([[20, 0]]); assert.deepEqual(quietSegments(rec, all(rec), 'left'), [all(rec)]); });

test('step A alone is not enough: 10 s are needed', () => {
  assert.equal(analyze(record([[5, 1]])).left.checks.rest.v, 'INSUFFICIENT');
  assert.equal(analyze(record([[5, 1], [12, 3]])).left.checks.rest.v, 'OK');
});
test('one bump does not fail a steady stick', () => {
  const rec = record([[5, 1], [12, 3]]); for (let k = 900; k < 925; k++) rec.v[k * 4] = 140;
  const r = analyze(rec).left.checks.rest; assert.deepEqual([r.v, r.range], ['OK', 0]);
});
test('below 20 slices the range is the median, from 20 on the 90th percentile', () => {
  const short = record([[9, 0]]), long = record([[12, 0]]);
  for (const rec of [short, long]) for (let s = 0; s < 5; s++) rec.v[(75 + s * 125 + 40) * 4] = 138; // 5 bad slices
  const a = restCheck(short, [all(short)], 0, 0x40), b = restCheck(long, [all(long)], 0, 0x40);
  assert.deepEqual([a.slices < 20, a.median, a.range], [true, true, 0]); assert.deepEqual([b.slices >= 20, b.median, b.range], [true, false, 10]);
});

const rest = (x, y) => analyze(record([[30, 0, [x, y]]])).left.checks.rest;
test('a steady stick that rests off centre is flagged', () => {
  assert.equal(rest(0, 0).v, 'OK'); assert.equal(rest(-6, 0).v, 'OK');   // 0.047
  assert.equal(rest(-11, -8).v, 'BORDERLINE');                            // the reported (-0.09, -0.06)
  assert.equal(rest(0, 13).v, 'FAIL');                                    // 0.102
});
test('CALIBRATE when it rests where it lands', () => {
  const rec = flicks(record([[5, 1, [-11, -8]], [15, 3, [-11, -8]]]), 2, [-11, -8]), a = analyze(rec).left;
  assert.equal(a.checks.rest.v, 'CALIBRATE'); assert.equal(a.verdict, 'CALIBRATE THEN RETEST'); assert.match(reportText(analyze(rec)), /rest: CALIBRATE .*at \(-0\.09, -0\.06\) LIKE THE LANDINGS/);
  const other = flicks(record([[5, 1, [-11, -8]], [15, 3, [-11, -8]]]), 2, [0, 0]);
  assert.equal(analyze(other).left.checks.rest.v, 'BORDERLINE');
});
test('jitter still fails a stick that rests off centre where it lands', () => {
  const rec = flicks(record([[5, 1, [-11, -8]], [15, 3, [-11, -8]]]), 2, [-11, -8]); for (let k = 1500; k < 4500; k += 10) rec.v[k * 4] += 20;
  assert.equal(analyze(rec).left.checks.rest.v, 'FAIL');
});

test('triggers list the peak of every press in the session', () => {
  const rec = new Recording(), peaks = [229, 250, 248, 243]; let t = 0;
  const push = (x, code) => { rec.push(t, { v: [128, 128, 128, 128], b: [8, 0, 0, 0, x], tp: [0, 0, 0] }, marker(code, 0)); t += 4; };
  peaks.forEach((p, i) => { for (const x of [0, 90, p, p - 5, 60, 0]) for (let k = 0; k < 20; k++) push(x, i < 2 ? 10 : 11); }); for (let k = 0; k < 750; k++) push(0, 12);
  const a = analyze(rec); assert.deepEqual(a.r2.peaks, peaks); assert.equal(a.r2.v, 'OK'); assert.match(reportText(a), /R2: OK \| presses 229 250 248 243, at 0/);
  assert.equal(triggerCheck(rec, [0, 120], 4).presses, 1);
});
