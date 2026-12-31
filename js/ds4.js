// What a DS4 tells about itself, over USB and Bluetooth. Everything here only reads.
import { BOARD_REPORT, boardModel } from './parser.js';
import { crc32 } from './outputs.js';

// The factory calibration of the motion sensors. Over Bluetooth it has another number, and reading it there also makes
// the controller send full reports (0x11) instead of the short ones (as in the Linux driver).
export const MOTION_REPORT = { USB: 0x02, Bluetooth: 0x05 };

const limited = (promise, ms = 2000) => { let timer; return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer')), ms); })]).finally(() => clearTimeout(timer)); };

// Only the Bluetooth version of a DS4 has input report 0x11.
export const isDs4Bluetooth = d => !!d.collections?.some(c => c.inputReports?.some(r => r.reportId === 0x11));

export async function readBoard(d) { try { return boardModel(await limited(d.receiveFeatureReport(BOARD_REPORT))); } catch { return 'board not readable'; } }

// A page cannot see the Bluetooth address of a controller. The calibration numbers differ per unit and are the same over
// USB and Bluetooth, except for the order of the six gyro limits, so they tell which controller this is. null: not readable.
export function unitKey(d) {
  if (d.byteLength < 35) return null;
  const n = Array.from({ length: 17 }, (_, i) => d.getInt16(1 + i * 2, true));
  if (n.every(x => x === n[0])) return null;
  const text = [...n.slice(0, 3), ...n.slice(3, 9).sort((a, b) => a - b), ...n.slice(9)].join();
  return crc32(new TextEncoder().encode(text)).toString(16).padStart(8, '0');
}
export async function readUnitKey(d, bus) { try { return unitKey(await limited(d.receiveFeatureReport(MOTION_REPORT[bus]))); } catch { return null; } }
