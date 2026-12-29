import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReport } from '../js/parser.js';
import { readDs5, QUERIES } from '../js/ds5.js';
import { analyze } from '../js/analysis.js';
import { reportText, controllerText } from '../js/report.js';
import { Protocol } from '../js/protocol.js';
import { Recording } from '../js/recording.js';
import { robot } from './robot.js';
import { simulate, rng, CASES } from './simulate.js';
import { fakeDs5, ds5Report } from './fake-ds5.js';

const asDs5 = rec => {
  const out = Object.assign(new Recording(), { family: 'ds5' });
  for (let j = 0; j < rec.n; j++) out.push(rec.t[j], parseReport(1, ds5Report({ v: rec.v.subarray(j * 4, j * 4 + 4), b: [...rec.b.subarray(j * 5, j * 5 + 5)], tp: rec.tp.subarray(j * 3, j * 3 + 3) }), 'ds5'), rec.step[j]);
  return out;
};

test('USB and Bluetooth input reports', () => {
  const want = { v: [1, 2, 3, 4], b: [0x28, 0x51, 0x06, 200, 9], tp: [1, 0x234, 0x3aa], m: [-2, 300, 5, -8192, 8192, 1], jack: true }, usb = ds5Report(want);
  assert.deepEqual(parseReport(0x01, usb, 'ds5'), want);
  const bt = new Uint8Array(77); bt.set(new Uint8Array(usb.buffer), 1);
  assert.deepEqual(parseReport(0x31, new DataView(bt.buffer), 'ds5'), want);
  assert.equal(parseReport(0x01, new DataView(new ArrayBuffer(9)), 'ds5'), null);
});

test('controller info, stick numbers and usage', async () => {
  const d = fakeDs5(), i = await readDs5(d);
  assert.deepEqual([i.board, i.serial, i.color, i.firmware, i.update, i.batteryV, i.clone, i.note], ['BDM-030', 'A12301xxx00000001', 'Midnight Black', 'Jan 29 2024 10:11:12', '0x0630', 3.98, null, null]);
  assert.deepEqual(i.sticks, { left: { left: 100, top: 200, right: 65000, bottom: 64000, centreX: 32000, centreY: 32100 }, right: { left: 300, top: 400, right: 63000, bottom: 62000, centreX: 32200, centreY: 32300 } });
  assert.deepEqual([i.usage.hours.on, i.usage.hours.charging, i.usage.charges, i.usage.roundTrips.leftX, i.usage.errors.chargePower, i.usage.presses.Up, i.usage.presses.Mute], [100, 0, 77, 5000, 2, 1000, 1019]);
  const allowed = Object.values(QUERIES).map(q => [0x80, ...q].join()); for (const s of d.sent) assert.ok(allowed.includes(s.join()));
  const text = controllerText({ details: i }); assert.ok(text.length < 1000, `${text.length}`); assert.doesNotMatch(text, /[=&?]/);
});
test('old firmware is not asked for usage counters', async () => {
  const d = fakeDs5({ update: 0x0400 }), i = await readDs5(d); assert.equal(i.usage, null); assert.match(i.note, /no usage/); assert.ok(!d.sent.some(s => s[1] === 0x70));
});
test('clones are named and left alone', async () => {
  const future = fakeDs5({ date: 'Jan 29 2099' }); assert.match((await readDs5(future)).clone, /future/); assert.equal(future.sent.length, 0);
  for (const o of [{ silent: true }, { hang: true }]) { const d = fakeDs5(o), i = await readDs5(d, 50); assert.match(i.clone, /no answer/); assert.equal(d.sent.length, 1); assert.match(controllerText({ details: i }), /POSSIBLE CLONE/); }
});
test('over Bluetooth nothing is sent, and it is not called a clone', async () => {
  const d = fakeDs5({ bluetooth: true }), i = await readDs5(d); assert.equal(i.clone, null); assert.equal(d.sent.length, 0); assert.match(i.note, /USB/);
});

test('the sticks get the same verdicts as on a DS4, and the report still fits', () => {
  const meta = { id: 1234, label: 'a long label #14', device: { family: 'ds5', model: 'DS5', board: 'unknown board (hw 0x00001200)', pid: '0ce6', bus: 'Bluetooth' } };
  const bad = { L: { restJitter: 15, twitch: 15, weak: true, chatter: true }, R: { slop: 14, twitch: 15, chatter: true } };
  for (const [opts, left, right] of [...Object.values(CASES), [bad, 'REPLACE', 'REPLACE']]) for (const markers of [false, true]) {
    const a = analyze(asDs5(simulate(opts, { markers }))), text = reportText(a, meta);
    assert.deepEqual([a.left.verdict, a.right.verdict], [left, right]); assert.match(text, /limits provisional/); assert.ok(text.length < 1000, `${text.length}\n${text}`);
  }
});
test('guided test on a DS5 asks for Create and Mute and uses the taller touchpad', () => {
  const rec = Object.assign(new Recording(), { family: 'ds5' }), p = new Protocol((type, id, x) => { if (type === 'answer') rec.answers[id] = x; }); p.family = 'ds5'; let asked = '';
  const sample = robot(() => p.current(), {}, rng(7), 'ds5'); p.start();
  for (let k = 0; k < 100000 && p.running; k++) { const s = parseReport(1, ds5Report(sample()), 'ds5'), m = p.feed(k * 4, s); rec.push(k * 4, s, m); if (p.current().id === 'F-buttons') asked += p.current().detail; }
  assert.equal(p.running, false); assert.match(asked, /Create/); assert.match(asked, /Mute/); assert.doesNotMatch(asked, /Share/);
  const a = analyze(rec); assert.deepEqual([a.left.verdict, a.right.verdict, a.buttons.v, a.buttons.total, a.l2.v, a.r2.v, a.touch.v], ['PASS', 'PASS', 'OK', 19, 'OK', 'OK', 'OK']); assert.deepEqual(a.redo, []); assert.deepEqual([a.motion.v, a.vibration.v, a.lights.v, a.headphones.v], ['OK', 'OK', 'OK', 'OK']); assert.equal(rec.answers.muteLight, true);
  assert.match(reportText(a, {}, true), /of 0-1079/);
});
test('a rate other than 250 is reported', () => {
  const rec = asDs5(simulate()); for (let j = 0; j < rec.n; j++) rec.t[j] /= 2; assert.match(reportText(analyze(rec)), /RATE NOT 250/);
});

test('a DualSense Edge gives a warning, is not opened and gets nothing sent', async () => {
  const hooks = {}, edge = fakeDs5({ pid: 0x0df2 }), pad = fakeDs5(); let changes = 0;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { hid: { addEventListener: (n, f) => { hooks[n] = f; }, getDevices: async () => [edge], requestDevice: async () => [edge] } } });
  const { Controller } = await import('../js/hid.js'), c = new Controller({ onSample() {}, onChange() { changes++; } });
  await c.init(); assert.equal(c.edge, edge); assert.equal(c.device, null); assert.equal(edge.opened, false); assert.equal(edge.sent.length, 0); assert.ok(changes);
  hooks.disconnect({ device: edge }); assert.equal(c.edge, null);
  await c.open(pad); assert.equal(c.info().details.board, 'BDM-030'); assert.equal(c.info().family, 'ds5');
  await c.request(); assert.equal(c.device, pad, 'picking an Edge keeps the connected controller'); assert.equal(c.edge, edge);
});

test('outputs go out in order, end with off, and the tone is stopped', async () => {
  const { Controller } = await import('../js/hid.js'), pad = fakeDs5(), c = new Controller({ onSample() {}, onChange() {} });
  await c.open(pad); pad.sent.length = 0;
  c.output('heavy'); c.output('tone'); await c.output('off');
  assert.deepEqual(pad.reports.map(r => [r[0], r[1], r[4]]), [[2, 0x03, 255], [2, 0xb3, 0], [2, 0x03, 0]]);
  assert.deepEqual(pad.sent.map(s => s.slice(1).join()), ['6,4', '6,2', '6,2']);
  c.output('light'); await c.close(); assert.equal(pad.reports.at(-1)[3], 0); assert.equal(pad.opened, false);
});
test('a possible clone gets no tone, and Bluetooth gets nothing', async () => {
  const { Controller } = await import('../js/hid.js'), clone = fakeDs5({ date: 'Jan 29 2099' }), bt = fakeDs5({ bluetooth: true });
  for (const [pad, name, why] of [[clone, 'tone', /clone/], [bt, 'heavy', /USB cable/]]) { const c = new Controller({ onSample() {}, onChange() {} }); await c.open(pad); await assert.rejects(c.output(name), why); assert.equal(pad.sent.length, 0); }
  assert.equal(bt.reports.length, 0);
});

test('DS4 tone: waiting for Chrome never blocks off, and a tone that starts too late is stopped', async () => {
  const { Controller } = await import('../js/hid.js'), pad = fakeDs5({ pid: 0x09cc }), problems = [], tones = []; let started, stopped = 0;
  const c = new Controller({ onSample() {}, onChange() {}, onProblem: p => problems.push(p), onTone: p => tones.push(p), tone: () => new Promise((ok, no) => { started = { ok: () => ok(() => stopped++), no }; }) });
  await c.open(pad);
  await c.output('tone'); await c.output('off'); assert.deepEqual([...pad.reports.at(-1)].slice(0, 9), [5, 3, 0, 0, 0, 0, 0, 0, 64]);
  started.ok(); await new Promise(r => setTimeout(r)); assert.equal(stopped, 1);
  await c.output('tone'); started.ok(); await new Promise(r => setTimeout(r)); assert.equal(stopped, 1); await c.output('off'); assert.equal(stopped, 2);
  await c.output('tone'); started.no(Object.assign(new Error('no sound output'), { short: 'none' })); await new Promise(r => setTimeout(r)); assert.deepEqual(problems, ['no sound output']); await c.close();
  assert.deepEqual(tones, ['the tone started too late', 'the tone started too late', '', 'the tone started too late', 'none']);
});
test('DS4 tone: says which part went wrong', async t => {
  const { ds4Tone } = await import('../js/outputs.js'), old = Object.getOwnPropertyDescriptor(globalThis, 'navigator'); let devices = [], deny = false, sinkError = null;
  const node = { connect: x => x, gain: {}, frequency: {}, start() {} };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => { if (deny) throw new Error('denied'); return { getTracks: () => [] }; }, enumerateDevices: async () => devices } } });
  globalThis.AudioContext = class { state = 'running'; createOscillator() { return node; } createGain() { return node; } createMediaStreamDestination() { return node; } async resume() {} close() {} };
  globalThis.Audio = class { pause() {} async play() {} async setSinkId() { if (sinkError) throw sinkError; } };
  t.after(() => { delete globalThis.AudioContext; delete globalThis.Audio; if (old) Object.defineProperty(globalThis, 'navigator', old); else delete globalThis.navigator; });
  devices = [{ kind: 'audiooutput', deviceId: 'a', label: 'Speakers' }]; await assert.rejects(ds4Tone(), e => e.short === 'no sound output found' && /It lists: Speakers\./.test(e.message));
  devices.push({ kind: 'audiooutput', deviceId: 'b', label: 'Wireless Controller (054c:09cc)' }); assert.equal(typeof await ds4Tone(), 'function');
  sinkError = new Error('sink gone'); await assert.rejects(ds4Tone(), e => e.short === 'the tone could not be played: sink gone');
  deny = true; await assert.rejects(ds4Tone(), e => e.short === 'microphone not allowed');
});
