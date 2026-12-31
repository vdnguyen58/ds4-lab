import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReport, boardModel, batteryOf } from '../js/parser.js';

const usb = () => { const d = new Uint8Array(63); d.set([1, 2, 3, 4, 0x28, 0x41, 0x02, 200, 9]); d.set([0x05, 0x34, 0xa2, 0x3a, 0x80], 34); [-2, 300, 5, -8192, 8192, 1].forEach((x, i) => new DataView(d.buffer).setInt16(12 + i * 2, x, true)); d[29] = 0x3b; return d; };
const want = { v: [1, 2, 3, 4], b: [0x28, 0x41, 0x02, 200, 9], tp: [1, 0x234, 0x3aa], m: [-2, 300, 5, -8192, 8192, 1], jack: true };

test('USB report 0x01', () => assert.deepEqual(parseReport(0x01, new DataView(usb().buffer)), want));
test('Bluetooth report 0x11 is the same, 2 bytes later', () => {
  const d = new Uint8Array(77); d.set(usb(), 2);
  assert.deepEqual(parseReport(0x11, new DataView(d.buffer)), want);
});
test('battery: level and cable, 2 bytes later over Bluetooth', () => {
  const at = (id, size, i, x) => { const d = new Uint8Array(size); d[i] = x; return batteryOf(id, new DataView(d.buffer)); };
  assert.deepEqual(at(0x01, 63, 29, 0x1b), { level: 11, cable: true }); assert.deepEqual(at(0x11, 77, 31, 0x07), { level: 7, cable: false }); assert.deepEqual(at(0x11, 77, 31, 0x2a), { level: 10, cable: false });
  assert.equal(at(0x01, 9, 0, 0), null); assert.equal(at(0x05, 63, 29, 0), null);
});
test('finger flags', () => { const d = usb(); d[34] = 0x80; d[38] = 0x01; assert.equal(parseReport(0x01, new DataView(d.buffer)).tp[0], 2); });
test('board model from feature report 0xA3', () => {
  const board = hi => { const d = new Uint8Array(49); d[0] = 0xa3; d[0x24] = hi; return boardModel(new DataView(d.buffer)); };
  const want = { 0x31: 'JDM-001', 0x43: 'JDM-011', 0x54: 'JDM-030', 0x64: 'JDM-040', 0x74: 'JDM-040', 0x81: 'JDM-020', 0x83: 'JDM-020', 0x93: 'JDM-020', 0x90: 'JDM-050', 0xa0: 'JDM-050', 0xa4: 'JDM-050', 0xb0: 'JDM-055 (Scuf)', 0xb4: 'JDM-055', 0x75: 'unknown board (hw 7500)' };
  for (const [hi, name] of Object.entries(want)) assert.equal(board(Number(hi)), name);
  assert.equal(boardModel(new DataView(new ArrayBuffer(10))), 'clone or unknown board');
});
test('short and unknown reports are ignored', () => {
  assert.equal(parseReport(0x01, new DataView(new ArrayBuffer(9))), null);
  assert.equal(parseReport(0x05, new DataView(new ArrayBuffer(63))), null);
});
