// The app must never change anything on the controller or use the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BOARD_REPORT } from '../js/parser.js';
import { ASK, ANSWER, INFO_REPORT, QUERIES } from '../js/ds5.js';

const root = new URL('../', import.meta.url);
const files = ['index.html', 'style.css', ...fs.readdirSync(new URL('js/', root)).map(f => 'js/' + f)].map(f => [f, fs.readFileSync(new URL(f, root), 'utf8')]);

const calls = name => files.flatMap(([f, s]) => [...s.matchAll(new RegExp(name + '\\(([^)]*)\\)', 'g'))].map(m => `${f} ${m[1]}`));
test('nothing is sent but the read-only DS5 questions', () => {
  for (const [f, s] of files) assert.doesNotMatch(s, /sendReport/, f);
  assert.equal(files.reduce((n, [, s]) => n + s.split('sendFeatureReport').length - 1, 0), 1);
  assert.deepEqual(calls('sendFeatureReport'), ['js/ds5.js ASK, question']); assert.equal(ASK, 0x80);
  // Serial number, battery voltage, read stick numbers, read usage counters. [12, 1] would WRITE the stick numbers,
  // [3, ...] unlocks the memory and [1, 1] restarts the controller: those must never be in this list.
  assert.deepEqual(QUERIES, { serial: [1, 19], battery: [2, 6], sticks: [12, 2], usage: [0x70, 1] });
});
test('the only feature reports read are the board model and the DS5 info', () => {
  assert.deepEqual(calls('receiveFeatureReport').sort(), ['js/ds5.js ANSWER', 'js/ds5.js INFO_REPORT', 'js/hid.js BOARD_REPORT']);
  assert.deepEqual([BOARD_REPORT, ANSWER, INFO_REPORT], [0xa3, 0x81, 0x20]);
});
test('no network calls', () => {
  for (const [f, s] of files) assert.doesNotMatch(s.replace("xmlns='http://www.w3.org/2000/svg'", ''), /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|https?:\/\//, f);
  assert.match(files[0][1], /connect-src 'none'/);
});
