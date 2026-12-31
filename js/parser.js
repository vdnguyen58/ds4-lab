// DS4 or DS5 input report -> sample. Pure, no DOM. Both give the same sample, so one analysis serves both.
// DS4 USB 0x01: data bytes 0-3 sticks, 4-6 buttons, 7-8 triggers, 34+ touch. Bluetooth 0x11: the same, 2 bytes later.
// DS5 USB 0x01: data bytes 0-3 sticks, 4-5 triggers, 7-9 buttons, 32+ touch. Bluetooth 0x31: the same, 1 byte later.

// Motion: DS4 data bytes 12-23, DS5 15-26: gyro x y z, then accelerometer x y z, 16 bits each, not calibrated.
// jack: something is in the headphone jack. The DS5 bit is the one the Linux driver uses; the DS4 bit is not confirmed.

export const SONY = 0x054c;
export const MODELS = { 0x05c4: 'V1', 0x09cc: 'V2', 0x0ce6: 'DS5', 0x0df2: 'DualSense Edge' };
export const EDGE = 0x0df2; // recognised, but not supported yet
export const familyOf = pid => pid === 0x0ce6 ? 'ds5' : 'ds4';
export const nameOf = device => device?.family === 'ds5' ? 'DS5' : `DS4 ${device?.model ?? ''}`.trim();

// Board model from feature report 0xA3 (read only), as decoded by dualshock-tools (MIT, (c) 2024 the_al).
// d starts with the report id. Clones give a short report.
export const BOARD_REPORT = 0xa3;
export function boardModel(d) {
  if (d.byteLength < 49 || d.getUint8(0) !== BOARD_REPORT) return 'clone or unknown board';
  const hw = d.getUint16(0x23, true), a = hw >> 8;
  if (a === 0x31) return 'JDM-001';
  if (a === 0x43) return 'JDM-011';
  if (a === 0x54) return 'JDM-030';
  if (a >= 0x64 && a <= 0x74) return 'JDM-040';
  if ((a > 0x80 && a < 0x84) || a === 0x93) return 'JDM-020';
  if (a === 0xa4 || a === 0x90 || a === 0xa0) return 'JDM-050';
  if (a === 0xb0) return 'JDM-055 (Scuf)';
  if (a === 0xb4) return 'JDM-055';
  return `unknown board (hw ${hw.toString(16).padStart(4, '0')})`;
}

// d is a DataView without the report id (what WebHID gives). Returns null for anything that is not a full report,
// for example the short 0x01 reports a controller sends over Bluetooth before it is switched to full mode.
export function parseReport(reportId, d, family = 'ds4') {
  if (family === 'ds5') return parseDs5(reportId, d);
  const off = reportId === 0x11 ? 2 : reportId === 0x01 ? 0 : -1;
  if (off < 0 || d.byteLength < off + 42) return null;
  const u = i => d.getUint8(off + i);
  return {
    v: [u(0), u(1), u(2), u(3)],       // LX LY RX RY, 0-255, centre 128
    b: [u(4), u(5), u(6), u(7), u(8)], // dpad + face | L1 R1 L2 R2 Share Options L3 R3 | PS, touchpad click | L2 | R2
    tp: [
      (u(34) & 0x80 ? 0 : 1) | (u(38) & 0x80 ? 0 : 2), // bit 0 finger 1 down, bit 1 finger 2 down
      u(35) | ((u(36) & 0x0f) << 8),
      (u(36) >> 4) | (u(37) << 4),
    ],
    m: motion(d, off + 12),
    jack: !!(u(29) & 0x20),
  };
}

// Battery of a DS4, from a full report: level 0-10 in steps of 10%, estimated by the controller from the voltage. With the
// cable in, 11 is full, and 14 and 15 are charging errors (as in the Linux driver). null for anything else.
export function batteryOf(reportId, d) {
  const at = reportId === 0x11 ? 31 : reportId === 0x01 ? 29 : -1;
  if (at < 0 || d.byteLength < at + 13) return null;
  const x = d.getUint8(at); return { level: x & 0x0f, cable: !!(x & 0x10) };
}

const motion = (d, at) => [0, 2, 4, 6, 8, 10].map(i => d.getInt16(at + i, true));

function parseDs5(reportId, d) {
  const off = reportId === 0x31 ? 1 : reportId === 0x01 ? 0 : -1;
  if (off < 0 || d.byteLength < off + 40) return null;
  const u = i => d.getUint8(off + i);
  return {
    v: [u(0), u(1), u(2), u(3)],
    b: [u(7), u(8), u(9), u(4), u(5)], // as above; Create is in the place of Share, and byte 2 also has Mute (4)
    tp: [(u(32) & 0x80 ? 0 : 1) | (u(36) & 0x80 ? 0 : 2), u(33) | ((u(34) & 0x0f) << 8), (u(34) >> 4) | (u(35) << 4)],
    m: motion(d, off + 15),
    jack: d.byteLength > off + 53 && !!(u(53) & 0x01),
  };
}
