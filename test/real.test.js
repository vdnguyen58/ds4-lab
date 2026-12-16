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

const text = name => gunzipSync(fs.readFileSync(new URL(`./fixtures/${name}.csv.gz`, import.meta.url))).toString().trim();
function load(name) {
  const rec = new Recording();
  for (const line of text(name).split('\n').slice(1)) {
    const c = line.split(','), n = c.slice(0, 13).map(Number), [id, attempt] = c[13].split('#');
    rec.push(n[0], { v: n.slice(1, 5), b: n.slice(5, 10), tp: n.slice(10, 13) }, id ? marker(stepById(id).code, attempt - 1) : 0);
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
test('#10 session 3: both sticks are worn', () => {
  const a = review('ds4-10-session-3'), ys = s => a[s].checks.position.windows.map(w => w.y);
  for (const s of ['left', 'right']) { assert.equal(a[s].verdict, 'REPLACE'); assert.equal(a[s].checks.position.v, 'FAIL'); assert.equal(a[s].checks.position.axis, 'Y'); }
  near(Math.min(...ys('left')), 0); near(Math.max(...ys('left')), 0.110); near(Math.min(...ys('right')), -0.102); near(Math.max(...ys('right')), 0.038);
});
test('the CSV export gives back the same file', () => assert.equal(exportText({ label: '' }, load('ds4-10-session-3'), 'csv'), text('ds4-10-session-3')));
