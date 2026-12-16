// WebHID connection. Read only: it listens to input reports and reads one feature report (the board model). It never
// sends anything to the controller.
import { SONY, MODELS, BOARD_REPORT, boardModel, parseReport } from './parser.js';

const filters = Object.keys(MODELS).map(pid => ({ vendorId: SONY, productId: Number(pid) }));
const isDs4 = d => d.vendorId === SONY && d.productId in MODELS;

async function readBoard(d) {
  const timeout = new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 2000));
  try { return boardModel(await Promise.race([d.receiveFeatureReport(BOARD_REPORT), timeout])); } catch { return 'board not readable'; }
}

export class Controller {
  constructor({ onSample, onChange }) {
    Object.assign(this, { onSample, onChange, device: null, opening: null, board: '', bus: 'USB', error: '', supported: 'hid' in navigator });
    this.count = 0; this.windowStart = 0; this.rate = 0; this.lastReport = -1e9;
    this.listener = e => this.report(e);
  }

  // Reopen a controller that already has permission, now and whenever one is plugged in.
  async init() {
    if (!this.supported) { this.error = 'This browser has no WebHID. Use Chrome on a computer.'; this.onChange(); return; }
    navigator.hid.addEventListener('connect', e => { if (!this.device && isDs4(e.device)) this.open(e.device); });
    navigator.hid.addEventListener('disconnect', e => { if (e.device === this.opening) this.opening = null; if (e.device === this.device) this.lost(); });
    const known = (await navigator.hid.getDevices()).find(isDs4);
    if (known) await this.open(known);
  }

  // Shows Chrome's device picker. Needs a real click.
  async request() {
    const [d] = await navigator.hid.requestDevice({ filters });
    if (d && d !== this.device) { await this.close(); await this.open(d); }
    return !!this.device;
  }

  async open(d) {
    if (this.opening === d) return;
    this.opening = d;
    try {
      if (!d.opened) await d.open();
      const board = await readBoard(d);
      if (this.opening !== d) return; // unplugged meanwhile
      this.board = board;
      d.addEventListener('inputreport', this.listener);
      this.device = d; this.error = ''; this.bus = 'USB'; this.count = 0; this.rate = 0; this.windowStart = 0;
    } catch (e) { this.error = `Could not open the controller: ${e.message}`; }
    this.opening = null; this.onChange();
  }

  async close() {
    const d = this.device; if (!d) return;
    this.lost();
    await d.close();
  }

  lost() {
    this.device.removeEventListener('inputreport', this.listener);
    this.device = null; this.rate = 0; this.onChange();
  }

  report(e) {
    const s = parseReport(e.reportId, e.data);
    if (!s) {
      if (e.reportId === 0x01 && !this.error) { this.error = 'The controller sends short reports (Bluetooth). Use a USB cable.'; this.onChange(); }
      return;
    }
    const t = e.timeStamp || performance.now();
    if (e.reportId === 0x11) this.bus = 'Bluetooth';
    if (t - this.windowStart >= 1000) { this.rate = t - this.windowStart < 2000 ? Math.round(this.count * 1000 / (t - this.windowStart)) : 0; this.windowStart = t; this.count = 0; }
    this.count++; this.lastReport = t;
    this.onSample(t, s);
  }

  get rateHz() { return this.device && performance.now() - this.lastReport < 1500 ? this.rate : 0; }

  info() {
    const d = this.device;
    return d && { name: d.productName || 'DS4', model: MODELS[d.productId], board: this.board, pid: d.productId.toString(16).padStart(4, '0'), bus: this.bus };
  }
}
