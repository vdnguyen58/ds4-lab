// The original synthetic cases keep their verdicts, with and without step markers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../js/analysis.js';
import { reportText, reportJson } from '../js/report.js';
import { Recording } from '../js/recording.js';
import { simulate, CASES } from './simulate.js';

for (const markers of [false, true]) for (const [name, [opts, left, right, culprit]] of Object.entries(CASES)) {
  test(`${name}${markers ? ' (step markers)' : ''}`, () => {
    const a = analyze(simulate(opts, { markers }));
    assert.deepEqual([a.left.verdict, a.right.verdict], [left, right], reportText(a));
    const bad = left !== 'PASS' ? a.left : a.right;
    if (culprit) for (const [c, r] of Object.entries(bad.checks)) {
      if (c === culprit) assert.ok(['FAIL', 'CALIBRATE'].includes(r.v), `${c} must be the failing check`);
      else assert.ok(['OK', 'INSUFFICIENT'].includes(r.v), `${c} must not fail too`);
    }
  });
}

test('reports never look like a query string', () => {
  const meta = { id: 3, label: 'a=1&b=2?c', startedAt: '2026-12-15T10:00:00.000Z', device: { model: 'V2', pid: '09cc', bus: 'USB' } };
  for (const [opts] of Object.values(CASES)) {
    const a = analyze(simulate(opts));
    for (const s of [reportText(a, meta), reportText(a, meta, true), reportJson(a, meta), reportText(analyze(new Recording()), meta)]) assert.doesNotMatch(s, /[=&?]/);
    assert.equal(JSON.parse(reportJson(a, meta)).left.verdict, a.left.verdict);
  }
});

test('the compact report has one line per check', () => {
  const lines = reportText(analyze(simulate())).split('\n');
  for (const c of ['rest', 'landing', 'edge twitch', 'circle']) assert.equal(lines.filter(l => l.startsWith(`  ${c}: `)).length, 2);
  assert.ok(lines.length <= 18 && lines.every(l => l.length < 400), lines.join('\n'));
});

test('a 30 minute recording does not break the analysis', () => {
  const rec = new Recording(), s = { v: [128, 128, 128, 128], b: [8, 0, 0, 0, 0], tp: [0, 0, 0] };
  for (let k = 0; k < 450000; k++) rec.push(k * 4, s);
  assert.equal(analyze(rec).left.checks.rest.v, 'OK');
});
