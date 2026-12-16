import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReport } from '../js/parser.js';

const usb = () => { const d = new Uint8Array(63); d.set([1, 2, 3, 4, 0x28, 0x41, 0x02, 200, 9]); d.set([0x05, 0x34, 0xa2, 0x3a, 0x80], 34); return d; };
const want = { v: [1, 2, 3, 4], b: [0x28, 0x41, 0x02, 200, 9], tp: [1, 0x234, 0x3aa] };

test('USB report 0x01', () => assert.deepEqual(parseReport(0x01, new DataView(usb().buffer)), want));
test('Bluetooth report 0x11 is the same, 2 bytes later', () => {
  const d = new Uint8Array(77); d.set(usb(), 2);
  assert.deepEqual(parseReport(0x11, new DataView(d.buffer)), want);
});
test('finger flags', () => { const d = usb(); d[34] = 0x80; d[38] = 0x01; assert.equal(parseReport(0x01, new DataView(d.buffer)).tp[0], 2); });
test('short and unknown reports are ignored', () => {
  assert.equal(parseReport(0x01, new DataView(new ArrayBuffer(9))), null);
  assert.equal(parseReport(0x05, new DataView(new ArrayBuffer(63))), null);
});
