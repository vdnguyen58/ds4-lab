// What a DualSense (DS5) tells about itself: board, firmware, serial number, battery, stick numbers and usage counters.
// Commands and layouts come from dualshock-tools (MIT, (c) 2024 the_al).
//
// A DS5 only answers when asked: the question goes out as feature report 0x80, the answer is read from 0x81. QUERIES is
// the complete list of what this app may send. They all only read; test/safety.test.js keeps it that way.

export const INFO_REPORT = 0x20, ASK = 0x80, ANSWER = 0x81;
export const QUERIES = { serial: [1, 19], battery: [2, 6], sticks: [12, 2], usage: [0x70, 1] };

const USAGE_FROM = 0x0453; // first firmware update version that has the usage counters
const USAGE_PAGES = 6, PAGE = 56;
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const hex = (x, n) => '0x' + x.toString(16).padStart(n, '0');

const BOARDS = { 0x03: 'BDM-010', 0x04: 'BDM-020', 0x05: 'BDM-030', 0x06: 'BDM-040', 0x07: 'BDM-050', 0x08: 'BDM-050', 0x09: 'BDM-060R', 0x11: 'BDM-060M', 0x13: 'BDM-060X' };
// The 5th and 6th characters of the serial number. Special editions are shown by their code.
const COLORS = { '00': 'White', '01': 'Midnight Black', '02': 'Cosmic Red', '03': 'Nova Pink', '04': 'Galactic Purple', '05': 'Starlight Blue', '06': 'Grey Camouflage', '07': 'Volcanic Red', '08': 'Sterling Silver', '09': 'Cobalt Blue', '10': 'Chroma Teal', '11': 'Chroma Indigo', '12': 'Chroma Pearl', '30': '30th Anniversary' };
export const colorOf = serial => COLORS[serial.slice(4, 6)] ?? `special or unknown colour ${serial.slice(4, 6)}`.trim();

// d starts with the report id. Returns null for anything that is not a full DS5 answer.
export function decodeInfo(d) {
  if (d.byteLength !== 64 || d.getUint8(0) !== INFO_REPORT) return null;
  const text = (a, b) => { let s = ''; for (let i = a; i < b; i++) s += String.fromCharCode(d.getUint8(i)); return s.replace(/[^\w: ]/g, '').trim(); };
  const hw = d.getUint32(24, true);
  return { board: BOARDS[(hw >> 8) & 0xff] ?? `unknown board (hw ${hex(hw, 8)})`, firmware: `${text(1, 12)} ${text(12, 20)}`, update: d.getUint16(44, true), year: Number(text(1, 12).slice(-4)) };
}

const PRESSES = ['Up', 'Down', 'Left', 'Right', 'Triangle', 'Cross', 'Square', 'Circle', 'L1', 'L2', 'L3', 'R1', 'R2', 'R3', 'Touch', 'Touchpad', 'Options', 'Create', 'PS', 'Mute'];
// d is the counter block without its first (status) byte. A counter that was never written is all ones.
export function decodeUsage(d) {
  const u8 = i => { const x = d.getUint8(i); return x === 0xff ? 0 : x; }, u16 = i => { const x = d.getUint16(i, true); return x === 0xffff ? 0 : x; }, u32 = i => { const x = d.getUint32(i, true); return x === 0xffffffff ? 0 : x; };
  const hours = i => Math.round(u32(i) / 360) / 10;
  return {
    hours: { on: hours(21), charging: hours(25), haptics: hours(29), triggerL2: hours(33), triggerR2: hours(37) },
    charges: u16(41), fullCharges: u16(60), usbConnections: u16(66), bluetoothConnections: u16(68),
    roundTrips: { leftX: u32(86), leftY: u32(92), rightX: u32(98), rightY: u32(104) },
    presses: Object.fromEntries(PRESSES.map((name, i) => [name, u32(110 + i * 4)])),
    errors: { chargeVoltage: u8(57), chargeTemperature: u8(58), chargePower: u8(59), subCpuStart: u16(72) },
  };
}

// The 12 stick calibration numbers.
export function decodeSticks(d) {
  const n = i => d.getUint16(i * 2, true), stick = (a, b, c) => ({ left: n(a), top: n(a + 1), right: n(b), bottom: n(b + 1), centreX: n(c), centreY: n(c + 1) });
  return { left: stick(0, 4, 8), right: stick(2, 6, 10) };
}

const limited = (promise, ms) => { let timer; return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer')), ms); })]).finally(() => clearTimeout(timer)); };

// Bluetooth reports of a DS5 include output report 0x31, which USB does not have.
export const isBluetooth = d => !!d.collections?.some(c => c.outputReports?.some(r => r.reportId === 0x31));

export async function readDs5(d, timeoutMs = 2000) {
  const out = { board: 'board not readable', serial: null, color: null, firmware: null, update: null, batteryV: null, sticks: null, usage: null, clone: null, note: null };

  // Asks one question and collects the pages of the answer. null: the controller does not know the question.
  async function ask(name, length, pages = 1) {
    const [device, action] = QUERIES[name], bytes = new Uint8Array(length * pages); let page = 0;
    const size = d.collections?.flatMap(c => c.featureReports ?? []).find(r => r.reportId === ASK)?.items?.[0]?.reportCount ?? 63;
    const question = new Uint8Array(size); question.set(QUERIES[name]);
    await limited(d.sendFeatureReport(ASK, question), timeoutMs);
    for (let tries = 0; tries < 15 + pages; tries++) {
      const a = await limited(d.receiveFeatureReport(ANSWER), timeoutMs), state = a.byteLength > 3 ? a.getUint8(3) : 0;
      // State 2: the last page, 3: more to come. The stick numbers may come back as action 4.
      if (a.byteLength >= 4 + length && a.getUint8(1) === device && (a.getUint8(2) === action || (name === 'sticks' && a.getUint8(2) === 4)) && (state === 2 || (state === 3 && pages > 1))) {
        bytes.set(new Uint8Array(a.buffer, a.byteOffset + 4, length), page * length); page++;
        if (page === pages) return new DataView(bytes.buffer);
        if (state === 2) return null;
      } else await wait(20);
    }
    return null;
  }

  try {
    const info = decodeInfo(await limited(d.receiveFeatureReport(INFO_REPORT), timeoutMs));
    if (!info) { out.clone = 'the controller info is not in the Sony format'; out.board = 'possible clone'; return out; }
    Object.assign(out, { board: info.board, firmware: info.firmware, update: hex(info.update, 4) });
    if (isBluetooth(d)) { out.note = 'use a USB cable to read the rest'; return out; }
    const clone = why => { out.clone = why; out.board = 'possible clone'; return out; };
    if (info.year > new Date().getFullYear()) return clone('firmware date in the future');

    // Every genuine DS5 answers this one. Clones may ignore it and then block, so they get no more questions.
    let sticks = null; try { sticks = await ask('sticks', 24); } catch { /* same as no answer */ }
    if (!sticks) return clone('no answer to the stick calibration question');
    out.sticks = decodeSticks(sticks);

    const serial = await ask('serial', 17);
    if (serial) { out.serial = String.fromCharCode(...new Uint8Array(serial.buffer)).replace(/[^A-Za-z0-9]/g, '') || null; out.color = out.serial && colorOf(out.serial); }
    const mv = (await ask('battery', 2))?.getUint16(0, true); out.batteryV = mv ? mv / 1000 : null;
    if (info.update < USAGE_FROM) out.note = 'this firmware has no usage counters';
    else {
      const usage = await ask('usage', PAGE, USAGE_PAGES);
      if (usage) out.usage = decodeUsage(new DataView(usage.buffer, 1)); else out.note = 'usage counters not readable';
    }
  } catch (e) { out.note = `controller info is incomplete: ${e.message}`; }
  return out;
}
