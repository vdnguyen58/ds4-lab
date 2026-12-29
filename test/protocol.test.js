// The guided test end to end: a simulated user follows the prompts, then the marked recording is analysed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Protocol } from '../js/protocol.js';
import { Recording } from '../js/recording.js';
import { analyze, pickSteps, lastSession } from '../js/analysis.js';
import { reportText } from '../js/report.js';
import { STEPS, markerStep } from '../js/steps.js';
import { robot } from './robot.js';
import { rng } from './simulate.js';

function bench(faults) {
  const rec = new Recording(), log = [], played = [];
  const p = new Protocol((type, id, m) => { log.push(`${type} ${id ?? ''}`.trim()); if (type === 'skipped') rec.skipped.push(m); if (type === 'answer') rec.answers[id] = m; }, name => played.push(name));
  const sample = robot(() => p.current(), faults, rng(7)); let t = 0;
  const tick = (s = sample()) => { const m = p.feed(t, s); rec.push(t, s, m); t += 4; };
  const until = (cond, limit = 400) => { for (let k = 0; k < limit * 250 && !cond(); k++) tick(); assert.ok(cond(), 'stuck at ' + JSON.stringify(p.current())); };
  return { rec, p, log, played, tick, until, sample, finish: () => until(() => !p.running), seconds: () => t / 1000 };
}

const FAULTS = {
  'healthy': [{}, 'PASS', 'PASS'],
  'right jitter at rest': [{ right: { restJitter: 15 } }, 'PASS', 'REPLACE', 'rest'],
  'left edge twitch': [{ left: { twitch: 15 } }, 'REPLACE', 'PASS', 'twitch'],
  'left constant offset': [{ left: { offset: [-8, -3] } }, 'CALIBRATE THEN RETEST', 'PASS', 'landing'],
  'right return slop': [{ right: { slop: 14 } }, 'PASS', 'REPLACE', 'landing'],
  'L3 chatter': [{ left: { chatter: true } }, 'REPLACE', 'PASS', 'click'],
  'left weak spot': [{ left: { weak: true } }, 'REPLACE', 'PASS', 'circle'],
};
for (const [name, [faults, left, right, culprit]] of Object.entries(FAULTS)) test('guided test: ' + name, () => {
  const b = bench(faults); b.p.start(); b.finish();
  const a = analyze(b.rec), text = reportText(a, {}, true);
  assert.deepEqual([a.left.verdict, a.right.verdict], [left, right], text);
  if (culprit) assert.ok(['FAIL', 'CALIBRATE'].includes((left !== 'PASS' ? a.left : a.right).checks[culprit].v), text);
  assert.equal(a.markers, STEPS.length);
  assert.deepEqual([a.buttons.v, a.l2.v, a.r2.v, a.touch.v, a.motion.v, a.vibration.v, a.lights.v, a.headphones.v], Array(8).fill('OK'), text);
  if (name === 'healthy') { assert.deepEqual(a.redo, []); assert.ok(b.seconds() < 270, `took ${b.seconds()} s`); }
});

test('landings come only from step B', () => {
  const b = bench({}); b.p.start(); b.finish();
  // Free play after the test: sloppy releases that must not count.
  const free = robot(() => ({ id: 'B-left', prompt: 'LEFT stick: flick UP' }), { left: { slop: 20 } }, rng(3));
  for (let k = 0; k < 5000; k++) b.tick(free());
  const a = analyze(b.rec);
  assert.equal(a.left.checks.landing.land.length, 8); assert.equal(a.left.verdict, 'PASS');
});

test('a skipped step is INCOMPLETE and says what to redo; redoing it completes the report', () => {
  const b = bench({}); b.p.start();
  b.until(() => b.p.current().id === 'B-left'); for (let k = 0; k < 600; k++) b.tick();
  b.p.skip(); b.finish();
  let a = analyze(b.rec);
  assert.equal(a.left.verdict, 'INCOMPLETE'); assert.deepEqual(a.redo, ['B-left']); assert.match(reportText(a), /TO REDO: B-left/); assert.match(reportText(a, {}, true), /B-left \(left stick: 8 flicks/);
  b.p.redo('B-left'); b.finish(); a = analyze(b.rec);
  assert.equal(a.left.verdict, 'PASS'); assert.deepEqual(a.redo, []);
});

test('redo uses the last attempt, and a skipped redo keeps the good one', () => {
  const b = bench({}); b.p.start(); b.finish();
  b.p.redo('C-left'); for (let k = 0; k < 100; k++) b.tick(); b.p.skip();
  assert.equal(b.p.running, false); assert.equal(analyze(b.rec).left.verdict, 'PASS');
  const seg = () => pickSteps(b.rec, lastSession(b.rec)).get(4)[0], first = seg();
  b.p.redo('C-left'); b.finish(); assert.ok(seg() > first);
});

test('redoing an earlier step in the middle of the test comes back to the current one', () => {
  const b = bench({}); b.p.start(); b.until(() => b.p.current().id === 'D-left');
  b.p.redo('A'); assert.equal(b.p.current().id, 'A');
  b.until(() => b.p.current().id !== 'A'); assert.equal(b.p.current().id, 'D-left'); assert.equal(b.p.current().attempt, 2);
  b.finish(); assert.equal(analyze(b.rec).left.verdict, 'PASS');
});

test('touching the controller during step A starts it again', () => {
  const b = bench({}); b.p.start(); for (let k = 0; k < 1000; k++) b.tick();
  b.tick({ v: [255, 128, 128, 128], b: [8, 0, 0, 0, 0], tp: [0, 0, 0] });
  assert.equal(b.p.current().attempt, 2); b.finish();
  assert.equal(analyze(b.rec).left.checks.rest.v, 'OK');
});

test('a wrong flick direction is asked again', () => {
  const b = bench({}); b.p.start(['B-left']);
  for (let k = 0; k < 340; k++) b.tick({ v: [k < 40 ? 0 : 128, 128, 128, 128], b: [8, 0, 0, 0, 0], tp: [0, 0, 0] });
  assert.match(b.p.current().detail, /That was LEFT/);
  assert.match(b.p.current().prompt, /flick RIGHT/); b.finish();
});

test('a trigger that does not return to zero fails', () => {
  const b = bench({ l2Stuck: 9 }); b.p.start(); b.finish();
  const a = analyze(b.rec); assert.equal(a.l2.v, 'FAIL'); assert.equal(a.r2.v, 'OK');
});

test('markers name the step of every sample', () => {
  const b = bench({}); b.p.start(); b.finish();
  const order = []; for (let k = 0; k < b.rec.n; k++) { const s = markerStep(b.rec.step[k]); if (s && order.at(-1) !== s.id) order.push(s.id); }
  assert.deepEqual(order, STEPS.map(s => s.id));
});

for (const [name, faults] of Object.entries({ 'drift 35%': { left: { offset: [45, 0] } }, 'drift 99%': { left: { offset: [127, 0] } }, 'wild jitter': { left: { restJitter: 60 } } })) test('a controller that never looks quiet is still tested: ' + name, () => {
  const b = bench(faults); b.p.start();
  for (let k = 0; k < 500; k++) b.tick();
  assert.match(b.p.current().detail, /LEFT stick is \d+% off centre/);
  b.finish();
  const a = analyze(b.rec), text = reportText(a);
  assert.deepEqual([a.left.verdict, a.right.verdict], ['REPLACE', 'PASS'], text);
  assert.match(text, /OFF CENTRE with hands off/); assert.ok(text.length < 1000); assert.deepEqual(a.redo, [], text);
  assert.equal(b.p.outcome['B-left'], 'skipped');
});

test('a button that hangs does not block step A and is named', () => {
  const b = bench({}); b.p.start(['A']);
  const held = { v: [128, 128, 128, 128], b: [0x28, 0, 0, 0, 0], tp: [0, 0, 0] };
  for (let k = 0; k < 500; k++) b.tick(held);
  assert.match(b.p.current().detail, /Cross pressed/);
  b.until(() => { b.tick(held); return !b.p.running; }, 20);
});

test('letting go within 8 s records a normal step A', () => {
  const b = bench({}); b.p.start();
  for (let k = 0; k < 1000; k++) b.tick({ v: [255, 128, 128, 128], b: [8, 0, 0, 0, 0], tp: [0, 0, 0] });
  b.finish(); assert.equal(analyze(b.rec).left.verdict, 'PASS');
});

for (const offset of [[-18, 18], [36, 0]]) test(`guided test: a steady stick resting at ${offset} does its flicks and needs calibration`, () => {
  const b = bench({ right: { offset } }); b.p.start(); b.finish();
  const a = analyze(b.rec), text = reportText(a);
  assert.equal(b.p.outcome['B-right'], 'done'); assert.deepEqual([a.left.verdict, a.right.verdict], ['PASS', 'CALIBRATE THEN RETEST'], text);
  assert.equal(a.right.checks.landing.land.length, 8); assert.deepEqual(a.redo, []); assert.ok(text.length < 1000);
});

const only = (steps, faults) => { const b = bench(faults); b.p.start(['A', ...steps]); b.finish(); const a = analyze(b.rec); return { ...b, a, text: reportText(a, {}, true) }; };
test('motion: a dead axis, a frozen sensor and one that was not turned enough', () => {
  const ok = only(['H'], {}); assert.equal(ok.a.motion.v, 'OK', ok.text); assert.match(ok.text, /MOTION: OK \| gravity 1\.00 g/); assert.ok(ok.seconds() < 40);
  const dead = only(['H'], { gyroDead: 1 }); assert.deepEqual([dead.a.motion.v, dead.a.motion.faults], ['FAIL', ['gyro Y dead']]); assert.ok(dead.seconds() < 60, 'the step ends by itself');
  const frozen = only(['H'], { frozen: 4096 }); assert.equal(frozen.a.motion.v, 'FAIL'); assert.match(frozen.text, /gyroscope frozen, accelerometer frozen/);
  const still = bench({}); still.p.start(['A', 'H']); still.until(() => still.p.current().id === 'H'); for (let k = 0; k < 600; k++) still.tick({ v: [128, 128, 128, 128], b: [8, 0, 0, 0, 0], tp: [0, 0, 0], m: [k % 2, 0, k % 3, 0, 8192 + k % 2, 0] });
  still.p.skip(); const a = analyze(still.rec); assert.equal(a.motion.v, 'INSUFFICIENT'); assert.ok(a.redo.includes('H')); assert.match(reportText(a), /MOTION: INSUFFICIENT \| .*not moved/);
});
test('motion does not count as stick rest, and does not change the stick verdicts', () => {
  const b = bench({}); b.p.start(); b.finish(); const a = analyze(b.rec);
  assert.ok(![...a.left.checks.position.windows, ...a.right.checks.position.windows].some(w => ['H', 'I', 'J', 'K'].includes(w.step)));
});
test('outputs: each part is played, answered and switched off', () => {
  const b = only(['I', 'J', 'K'], { no: ['RIGHT side'] });
  assert.deepEqual([...new Set(b.played)].sort(), ['blue', 'green', 'heavy', 'light', 'off', 'red', 'tone']); assert.equal(b.played.at(-1), 'off');
  assert.deepEqual(b.rec.answers, { vibrationLeft: true, vibrationRight: false, lightBar: true, jackDetected: true, sound: true });
  assert.equal(b.a.vibration.v, 'FAIL'); assert.match(b.text, /VIBRATION: FAIL \| right motor/); assert.match(b.text, /LIGHTS, HEADPHONE JACK: OK/);
});
test('outputs stop when a step is skipped, redone or the test ends', () => {
  for (const end of ['skip', 'redo', 'cancel', 'reset']) { const b = bench({}); b.p.start(['I', 'G']); b.until(() => b.played.at(-1) === 'heavy'); b.p[end](); assert.equal(b.played.at(-1), 'off', end); }
});
test('answers from the page: yes, no and again', () => {
  const b = bench({}), idle = { v: [128, 128, 128, 128], b: [8, 0, 0, 0, 0], tp: [0, 0, 0] }, wait = () => { for (let k = 0; k < 400; k++) b.tick(idle); };
  b.p.start(['I']); assert.throws(() => b.p.answer(true)); wait(); assert.ok(b.p.current().ask);
  b.p.answer('again'); wait(); assert.equal(b.played.filter(x => x === 'heavy').length, 2); assert.deepEqual(b.rec.answers, {});
  b.p.answer(false); wait(); b.p.answer(true); b.tick(idle); assert.equal(b.p.running, false); assert.deepEqual(b.rec.answers, { vibrationLeft: false, vibrationRight: true });
});
test('a button held down does not answer', () => {
  const b = bench({}); b.p.start(['I']); for (let k = 0; k < 1500; k++) b.tick({ v: [128, 128, 128, 128], b: [0x28, 0, 0, 0, 0], tp: [0, 0, 0] }); assert.deepEqual(b.rec.answers, {});
});
test('headphones that play without being detected: a remark on a DS4, a fault on a DS5', () => {
  const b = only(['K'], { jack: true }); assert.equal(b.a.headphones.v, 'OK'); assert.match(b.text, /plugging in was not detected/);
  b.rec.family = 'ds5'; assert.equal(analyze(b.rec).headphones.v, 'FAIL');
});
test('a tone that never played is NOT TESTED with the reason; one that played and was not heard is a FAIL', () => {
  const b = only(['K'], { no: ['tone'] }), line = () => reportText(analyze(b.rec)).match(/HEADPHONE JACK: .*/)[0];
  assert.equal(line(), 'HEADPHONE JACK: FAIL | no sound');
  b.rec.answers.toneProblem = ''; assert.equal(line(), 'HEADPHONE JACK: FAIL | no sound, the tone played, but was not heard');
  b.rec.answers.toneProblem = 'no sound output found'; assert.equal(line(), 'HEADPHONE JACK: NOT TESTED | no sound output found');
  b.rec.family = 'ds5'; b.rec.answers.jackDetected = false; assert.match(line(), /FAIL \| jack not detected/);
  b.rec.answers.sound = true; b.rec.answers.jackDetected = true; assert.match(line(), /OK/);
});
test('a V1 is asked for the plug, but never plays or asks about a tone', () => {
  const b = bench({}); b.p.model = b.rec.model = 'V1'; b.p.start(['A', 'K']); b.finish();
  assert.ok(!b.played.includes('tone')); assert.deepEqual(b.rec.answers, { jackDetected: true }); assert.equal(analyze(b.rec).headphones.v, 'NOT TESTED');
});
test('old recordings say 13 steps and have no motion line', () => {
  const b = bench({}); b.p.start(); b.until(() => b.p.current().id === 'H'); b.p.cancel(); b.rec.motion = false;
  const a = analyze(b.rec); assert.deepEqual(a.redo, []); assert.match(reportText(a), /13 of 13 steps/); assert.doesNotMatch(reportText(a), /MOTION|VIBRATION/);
});
