// The app must never store anything in the controller or use the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BOARD_REPORT } from '../js/parser.js';
import { ASK, ANSWER, INFO_REPORT, QUERIES } from '../js/ds5.js';
import { OUTPUTS, OUTPUT_REPORT, outputBytes, TONE } from '../js/outputs.js';

const root = new URL('../', import.meta.url);
const files = ['index.html', 'style.css', ...fs.readdirSync(new URL('js/', root)).map(f => 'js/' + f)].map(f => [f, fs.readFileSync(new URL(f, root), 'utf8')]);

const calls = name => files.flatMap(([f, s]) => [...s.matchAll(new RegExp(name + '\\(([^)]*)\\)', 'g'))].map(m => `${f} ${m[1]}`));
test('nothing is sent but the read-only DS5 questions and the outputs', () => {
  assert.deepEqual(calls('sendReport'), ['js/hid.js OUTPUT_REPORT[this.family], outputBytes(this.family, name']);
  assert.deepEqual(calls('sendFeatureReport').sort(), ['js/ds5.js ASK, question', 'js/hid.js ASK, command']); assert.equal(ASK, 0x80);
  // Serial number, battery voltage, read stick numbers, read usage counters. [12, 1] would WRITE the stick numbers,
  // [3, ...] unlocks the memory and [1, 1] restarts the controller: those must never be in this list.
  assert.deepEqual(QUERIES, { serial: [1, 19], battery: [2, 6], sticks: [12, 2], usage: [0x70, 1] });
  // Test device 6 is the sound chip: where the tone goes, tone on, tone off.
  assert.deepEqual(TONE, { route: [6, 4, 0, 0, 0, 0, 4, 0, 6], start: [6, 2, 1, 1, 0], stop: [6, 2, 0, 1, 0] });
});
test('the outputs are only motors, lights and volume, and never the adaptive triggers', () => {
  assert.deepEqual(OUTPUT_REPORT, { ds4: 0x05, ds5: 0x02 });
  const set = d => Object.fromEntries([...d].map((x, i) => [i, x]).filter(([, x]) => x));
  const want = {
    ds4: { off: { 7: 64 }, heavy: { 4: 255 }, light: { 3: 255 }, red: { 5: 255 }, green: { 6: 255 }, blue: { 7: 255 }, tone: {} },
    ds5: { off: { 46: 64 }, heavy: { 3: 255 }, light: { 2: 255 }, red: { 44: 255 }, green: { 45: 255 }, blue: { 46: 255 }, players: { 43: 31 }, mute: { 8: 1 }, tone: { 0: 0xb3, 4: 55, 5: 85 } },
  };
  for (const [family, size, base] of [['ds4', 31, { 0: 3 }], ['ds5', 47, { 0: 3, 1: 0xf7 }]]) {
    assert.deepEqual(OUTPUTS[family], Object.keys(want[family]));
    for (const name of OUTPUTS[family]) { const d = outputBytes(family, name); assert.equal(d.length, size); assert.deepEqual(set(d), { ...base, ...want[family][name] }, `${family} ${name}`); if (family === 'ds5') { assert.equal(d[0] & 0x0c, 0); assert.ok(d.slice(10, 32).every(x => x === 0)); } }
  }
  assert.throws(() => outputBytes('ds4', 'players')); assert.throws(() => outputBytes('ds5', 'constructor'));
});
test('the only feature reports read are the board model and the DS5 info', () => {
  assert.deepEqual(calls('receiveFeatureReport').sort(), ['js/ds5.js ANSWER', 'js/ds5.js INFO_REPORT', 'js/hid.js BOARD_REPORT']);
  assert.deepEqual([BOARD_REPORT, ANSWER, INFO_REPORT], [0xa3, 0x81, 0x20]);
});
test('no network calls', () => {
  for (const [f, s] of files) assert.doesNotMatch(s.replace("xmlns='http://www.w3.org/2000/svg'", ''), /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|https?:\/\//, f);
  assert.match(files[0][1], /connect-src 'none'/);
});
