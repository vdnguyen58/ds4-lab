// A pretend DualSense that answers like the layouts in ds5.js. Runs in Node and in a browser.
export function fakeDs5({ pid = 0x0ce6, date = 'Jan 29 2024', update = 0x0630, silent = false, hang = false, bluetooth = false } = {}) {
  const sent = [], listeners = new Set(); let answers = [];
  const page = (device, action, state, bytes) => { const d = new Uint8Array(64); d.set([0x81, device, action, state]); d.set(bytes, 4); return new DataView(d.buffer); };
  const text = s => [...s].map(c => c.charCodeAt(0));
  const d = {
    vendorId: 0x054c, productId: pid, productName: 'DualSense Wireless Controller', opened: false, sent,
    collections: [{ featureReports: [{ reportId: 0x80, items: [{ reportCount: 63 }] }], outputReports: [{ reportId: bluetooth ? 0x31 : 0x02 }] }],
    async open() { d.opened = true; }, async close() { d.opened = false; },
    addEventListener: (_, f) => listeners.add(f), removeEventListener: (_, f) => listeners.delete(f),
    emit: e => { for (const f of listeners) f(e); },
    async sendFeatureReport(id, data) {
      sent.push([id, data[0], data[1]]); if (data[0] === 6) return; if (hang) return new Promise(() => {}); if (silent) return;
      const [device, action] = data, u16 = a => a.flatMap(x => [x & 255, x >> 8]);
      if (device === 12) answers = [page(12, 2, 2, u16([100, 200, 300, 400, 65000, 64000, 63000, 62000, 32000, 32100, 32200, 32300]))];
      if (device === 1) answers = [page(1, 19, 2, text('A12301xxx00000001'))];
      if (device === 2) answers = [page(2, 6, 2, u16([3980]))];
      if (device === 0x70) {
        const all = new Uint8Array(336).fill(255), v = new DataView(all.buffer, 1);
        v.setUint32(21, 360000, true); v.setUint16(41, 77, true); v.setUint32(86, 5000, true); v.setUint8(59, 2);
        for (let i = 0; i < 20; i++) v.setUint32(110 + i * 4, 1000 + i, true);
        answers = Array.from({ length: 6 }, (_, i) => page(0x70, 1, i === 5 ? 2 : 3, all.slice(i * 56, i * 56 + 56)));
      }
    },
    reports: [], async sendReport(id, data) { d.reports.push([id, ...data]); },
    async receiveFeatureReport(id) {
      if (id !== 0x20) return (answers.length > 1 ? answers.shift() : answers[0]) ?? new DataView(new ArrayBuffer(64));
      const b = new Uint8Array(64); b[0] = 0x20; b.set(text(date), 1); b.set(text('10:11:12'), 12); b[25] = 0x05; b[44] = update & 255; b[45] = update >> 8;
      return new DataView(b.buffer);
    },
  };
  return d;
}

// A sample as the USB input report a DS5 would send for it.
export function ds5Report(s) {
  const d = new Uint8Array(63), [f, x, y] = s.tp; d.set(s.v, 0); d.set([s.b[3], s.b[4]], 4); d.set(s.b.slice(0, 3), 7);
  if (s.m) s.m.forEach((x, i) => new DataView(d.buffer).setInt16(15 + i * 2, x, true)); if (s.jack) d[53] = 1;
  d.set([f & 1 ? 1 : 0x80, x & 255, (x >> 8) | ((y & 15) << 4), y >> 4, f & 2 ? 2 : 0x80], 32);
  return new DataView(d.buffer);
}
