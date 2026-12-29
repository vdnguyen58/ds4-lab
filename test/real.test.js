// Real recordings whose raw data was reviewed by hand. The files are the app's own CSV exports, compressed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { analyze } from '../js/analysis.js';
import { exportText } from '../js/export.js';
import { reportText } from '../js/report.js';
import { Recording } from '../js/recording.js';
import { stepById, marker } from '../js/steps.js';
import { Protocol } from '../js/protocol.js';

const text = name => gunzipSync(fs.readFileSync(new URL(`./fixtures/${name}.csv.gz`, import.meta.url))).toString().trim();
function load(name) {
  const rec = new Recording(); rec.family = name.slice(0, 3);
  for (const line of text(name).split('\n').slice(1)) {
    const c = line.split(','), n = c.slice(0, 13).map(Number), [id, attempt] = c[13].split('#');
    rec.push(n[0], { v: n.slice(1, 5), b: n.slice(5, 10), tp: n.slice(10, 13), m: c.length > 14 ? c.slice(14, 20).map(Number) : undefined }, id ? marker(stepById(id).code, attempt - 1) : 0);
  }
  return rec;
}
const near = (a, b, d = 0.005) => assert.ok(Math.abs(a - b) <= d, `${a} is not about ${b}`);
const review = name => { const a = analyze(load(name)); assert.ok(reportText(a, { label: name }).length < 1000); assert.doesNotMatch(reportText(a, {}, true), /[=&?]/); return a; };

test('#4 session 1: one bump does not fail the left stick; the right one is worn', () => {
  const a = review('ds4-4-session-1'), l = a.left.checks, r = a.right.checks;
  assert.notEqual(l.position.v, 'FAIL'); assert.equal(l.rest.v, 'OK'); assert.notEqual(a.left.verdict, 'REPLACE');
  assert.ok(['BORDERLINE', 'FAIL'].includes(r.position.v));
  near(r.position.windows[0].x, -0.09); near(r.position.windows[0].y, -0.06); near(r.position.windows[0].sec, 56, 1);
});
test('#4 session 2: the right stick is worn, the left one and R2 are fine', () => {
  const a = review('ds4-4-session-2'), l = a.left.checks.position, r = a.right.checks.position;
  assert.equal(a.right.verdict, 'REPLACE'); assert.equal(r.v, 'FAIL'); assert.ok(r.worn); near(r.spread, 0.094); assert.equal(r.axis, 'X');
  assert.equal(l.v, 'OK'); near(Math.min(...l.windows.map(w => w.x)), 0.02); near(Math.max(...l.windows.map(w => w.x)), 0.045);
  assert.equal(a.r2.v, 'OK'); assert.deepEqual(a.r2.peaks, [213, 221, 250, 254, 244]); assert.ok(a.r2.varies);
});
test('#4 session 8: a new right stick with the old centre stored needs calibration, not another stick', () => {
  const a = review('ds4-4-session-8'), { position, landing } = a.right.checks;
  assert.equal(a.right.verdict, 'CALIBRATE THEN RETEST'); assert.equal(position.v, 'CALIBRATE'); near(position.mean[0], -0.14); near(position.mean[1], 0.14); near(position.spread, 0.008, 0.001);
  assert.equal(landing.land.length, 8); assert.equal(landing.pushes, 8); assert.ok(landing.spread <= 0.01); near(landing.worst, 0.142);
  assert.ok(!a.redo.includes('B-right')); assert.notEqual(a.left.verdict, 'REPLACE');
});
test('#17 session 6: both sticks are worn, the motion sensors work', () => {
  const a = review('ds4-17-session-6'), l = a.left.checks, r = a.right.checks, m = a.motion;
  assert.deepEqual([a.left.verdict, a.right.verdict], ['REPLACE', 'REPLACE']);
  assert.deepEqual([l.position.v, l.rest.v, l.landing.v, l.twitch.v], ['OK', 'FAIL', 'OK', 'FAIL']); near(l.twitch.rate, 13.8, 0.1);
  near(l.rest.rate, 2.39, 0.02); near(l.rest.big, 0.05); assert.equal(l.rest.range, 3); // only 3-count flicker: the reason for counting those
  assert.deepEqual([r.rest.v, r.twitch.v], ['FAIL', 'FAIL']); near(r.rest.big, 15.65, 0.1); near(r.rest.rate, 34.12, 0.1);
  assert.equal(m.v, 'OK'); near(m.gravity, 0.99); near(m.drift, 1.6, 0.1); near(m.noise, 0.28, 0.01); assert.deepEqual(m.missing, []);
});
test('#19 session 17: a V1 is no USB sound card, so hearing nothing says nothing about its jack', () => {
  const rec = load('ds4-19-session-17'); rec.answers = { vibrationLeft: true, vibrationRight: true, lightBar: true, jackDetected: true, sound: false }; // as saved
  assert.equal(analyze(rec).headphones.v, 'FAIL', 'without the model it is a plain no');
  rec.model = 'V1'; const a = analyze(rec), text = reportText(a, { label: '19' });
  assert.match(text, /^HEADPHONE JACK: NOT TESTED \| V1 does not play USB audio on this computer, plug detected$/m); assert.ok(text.length < 1000);
  assert.deepEqual([a.vibration.v, a.lights.v, a.motion.v], ['OK', 'OK', 'OK']);
});
test('healthy sticks have next to no 3-count spikes at rest', () => {
  for (const [name, ...sides] of [['ds5-healthy-session-4', 'left', 'right'], ['ds4-4-session-1', 'left'], ['ds4-4-session-2', 'left']]) for (const s of sides) assert.ok(analyze(load(name))[s].checks.rest.rate <= 0.1, name);
});
test('the CSV export with motion data gives back the same file', () => assert.equal(exportText({ label: '' }, load('ds4-17-session-6'), 'csv'), text('ds4-17-session-6')));
test('every real recording keeps its verdicts', () => {
  for (const [name, ...want] of [['ds4-4-session-1', 'BORDERLINE', 'REPLACE'], ['ds4-4-session-2', 'PASS', 'REPLACE'], ['ds4-10-session-3', 'REPLACE', 'REPLACE'], ['ds4-17-session-6', 'REPLACE', 'REPLACE'], ['ds4-19-session-17', 'REPLACE', 'BORDERLINE'], ['ds5-worn-left-session-3', 'REPLACE', 'BORDERLINE'], ['ds5-healthy-session-4', 'PASS', 'PASS']]) {
    const a = analyze(load(name)); assert.deepEqual([a.left.verdict, a.right.verdict], want, name);
  }
});
test('#10 session 3: both sticks are worn', () => {
  const a = review('ds4-10-session-3'), ys = s => a[s].checks.position.windows.map(w => w.y);
  for (const s of ['left', 'right']) { assert.equal(a[s].verdict, 'REPLACE'); assert.equal(a[s].checks.position.v, 'FAIL'); assert.equal(a[s].checks.position.axis, 'Y'); }
  near(Math.min(...ys('left')), 0); near(Math.max(...ys('left')), 0.110); near(Math.min(...ys('right')), -0.102); near(Math.max(...ys('right')), 0.038);
});
test('the CSV export gives back the same file', () => assert.equal(exportText({ label: '' }, load('ds4-10-session-3'), 'csv'), text('ds4-10-session-3')));
test('DS5 session 3: the left stick is worn, the right one only sits off centre', () => {
  const a = review('ds5-worn-left-session-3'), l = a.left.checks, r = a.right.checks;
  assert.equal(a.left.verdict, 'REPLACE'); assert.equal(l.position.v, 'FAIL'); assert.ok(l.position.worn); near(l.position.spread, 0.157); assert.equal(l.position.axis, 'X');
  assert.equal(l.rest.v, 'FAIL'); assert.equal(l.twitch.v, 'FAIL');
  assert.equal(a.right.verdict, 'BORDERLINE'); assert.equal(r.position.v, 'OK'); assert.equal(r.landing.v, 'CALIBRATE'); near(r.landing.mean[0], 0.05); assert.equal(r.rest.v, 'OK');
  assert.deepEqual([a.buttons.v, a.l2.v, a.r2.v, a.touch.v], ['OK', 'OK', 'OK', 'OK']);
});
test('DS5 session 4: a healthy controller passes everything', () => {
  const a = review('ds5-healthy-session-4');
  assert.deepEqual([a.left.verdict, a.right.verdict], ['PASS', 'PASS']); assert.deepEqual(a.redo, []);
  assert.deepEqual([a.buttons.v, a.l2.v, a.r2.v, a.touch.v], ['OK', 'OK', 'OK', 'OK']);
});
test('DS5 session 3: a stick that creeps back to centre is named and does not block step A', () => {
  const rec = load('ds5-worn-left-session-3'), p = new Protocol(); p.family = 'ds5'; p.start(['A']);
  let named = false, k = rec.t.findIndex(t => t >= 4000); // hands off, 34% off centre; 8 s of waiting and 5 s of recording at most
  for (const from = rec.t[k]; p.running && rec.t[k] - from < 13100; k++) {
    p.feed(rec.t[k], { v: [...rec.v.subarray(k * 4, k * 4 + 4)], b: [...rec.b.subarray(k * 5, k * 5 + 5)], tp: [...rec.tp.subarray(k * 3, k * 3 + 3)] });
    named ||= /LEFT stick is 3\d% off centre/.test(p.current().detail);
  }
  assert.ok(named); assert.equal(p.running, false);
});

test('motion data survives the export, and the columns come last', () => {
  const rec = new Recording(); rec.push(0, { v: [1, 2, 3, 4], b: [8, 0, 0, 0, 0], tp: [0, 0, 0], m: [-1, 2, -3, 4, 8192, 6] });
  const copy = new Recording(); copy.append(rec.slice(0, 1)); assert.ok(copy.motion);
  assert.equal(exportText({ label: '' }, copy, 'csv'), 't_ms,lx,ly,rx,ry,b4,b5,b6,l2,r2,touch,x1,y1,step,gx,gy,gz,ax,ay,az\n0,1,2,3,4,8,0,0,0,0,0,0,0,,-1,2,-3,4,8192,6');
  const old = rec.slice(0, 1); delete old.m; const o = new Recording(); o.append(old); assert.equal(o.motion, false);
});
