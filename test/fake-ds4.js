// A pretend DS4, over USB or Bluetooth, with a battery and motors. Runs in Node and in a browser.
export function fakeDs4({ v1 = false, bluetooth = false, unit = 1, broken = false } = {}) {
  const listeners = new Set(), d = {
    vendorId: 0x054c, productId: v1 ? 0x05c4 : 0x09cc, productName: 'Wireless Controller', opened: false, reports: [], bluetooth, level: 10, cable: !bluetooth, motors: 0,
    collections: [{ inputReports: [{ reportId: 1 }, ...(bluetooth ? [{ reportId: 0x11 }] : [])], outputReports: [{ reportId: bluetooth ? 0x11 : 5 }] }],
    async open() { d.opened = true; }, async close() { d.opened = false; },
    addEventListener: (_, f) => listeners.add(f), removeEventListener: (_, f) => listeners.delete(f),
    async sendReport(id, data) { if (broken) throw new Error('Failed to write the report.'); d.reports.push([id, ...data]); d.motors = data[bluetooth ? 6 : 4]; },
    async receiveFeatureReport(id) {
      if (id === 0xa3) { const x = new Uint8Array(49); x[0] = 0xa3; x[0x24] = v1 ? 0x31 : 0xb4; return new DataView(x.buffer); }
      if (id !== (bluetooth ? 5 : 2)) throw new Error('unknown report');
      // The six gyro limits are plus, minus, plus, minus... over USB and three plus, three minus over Bluetooth.
      const x = new DataView(new ArrayBuffer(bluetooth ? 41 : 37)), limits = [8800 + unit, -8801, 8802, -8803 - unit, 8804, -8805], order = bluetooth ? [0, 2, 4, 1, 3, 5] : [0, 1, 2, 3, 4, 5];
      x.setUint8(0, id); [unit, -2, 3, ...order.map(i => limits[i]), 540, 540, 8100, -8200 + unit, 8150, -8190, 8000, -8300].forEach((n, i) => x.setInt16(1 + i * 2, n, true)); return x;
    },
    emit(timeStamp = 0) {
      const x = new Uint8Array(bluetooth ? 77 : 63), at = bluetooth ? 2 : 0, v = new DataView(x.buffer); x.set([128, 128, 128, 128, d.button ? 0x28 : 8], at); x.set([0x80, 0, 0, 0, 0x80], at + 34);
      x[at + 7] = d.l2 ? d.l2 + (d.k ?? 0) % 2 * (d.wobble ?? 0) : 0; x[at + 29] = d.level | (d.cable ? 0x10 : 0); d.k = (d.k ?? 0) + 1; v.setInt16(at + 18, (d.k % 2 ? 1 : -1) * (d.motors ? 1500 : 20), true); v.setInt16(at + 20, 8192, true);
      const e = { reportId: bluetooth ? 0x11 : 1, data: v, timeStamp }; for (const f of [...listeners]) f(e);
    },
  };
  return d;
}
