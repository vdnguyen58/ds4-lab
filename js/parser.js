// DS4 input report -> sample. Pure, no DOM.
// USB 0x01: data bytes 0-3 sticks, 4-6 buttons, 7-8 triggers, 34+ touch. Bluetooth 0x11: the same, 2 bytes later.

export const SONY = 0x054c;
export const MODELS = { 0x05c4: 'V1', 0x09cc: 'V2' };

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
// for example the short 0x01 reports a DS4 sends over Bluetooth before it is switched to full mode.
export function parseReport(reportId, d) {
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
  };
}
