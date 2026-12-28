// WebHID connection. It listens to input reports and reads the board model (DS4) or the controller info (DS5, see
// ds5.js). It never changes anything on the controller.
import { SONY, MODELS, EDGE, BOARD_REPORT, boardModel, familyOf, parseReport } from './parser.js';
import { readDs5, isBluetooth } from './ds5.js';

export const EDGE_MESSAGE = 'This is a DualSense Edge, the pro version of the DS5 with back buttons and swappable stick modules. It is not supported yet, so it cannot be tested here. Nothing was sent to it.';

const filters = Object.keys(MODELS).map(pid => ({ vendorId: SONY, productId: Number(pid) }));
const isPad = d => d.vendorId === SONY && d.productId in MODELS;

async function readBoard(d) {
  const timeout = new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 2000));
  try { return boardModel(await Promise.race([d.receiveFeatureReport(BOARD_REPORT), timeout])); } catch { return 'board not readable'; }
}

export class Controller {
  constructor({ onSample, onChange }) {
    Object.assign(this, { onSample, onChange, device: null, opening: null, edge: null, family: 'ds4', details: null, board: '', bus: 'USB', error: '', supported: 'hid' in navigator });
    this.count = 0; this.windowStart = 0; this.rate = 0; this.lastReport = -1e9;
    this.listener = e => this.report(e);
  }

  // Reopen a controller that already has permission, now and whenever one is plugged in.
  async init() {
    if (!this.supported) { this.error = 'This browser has no WebHID. Use Chrome on a computer.'; this.onChange(); return; }
    navigator.hid.addEventListener('connect', e => { if (!this.device && isPad(e.device)) this.open(e.device); });
    navigator.hid.addEventListener('disconnect', e => { if (e.device === this.opening) this.opening = null; if (e.device === this.edge) { this.edge = null; this.onChange(); } if (e.device === this.device) this.lost(); });
    const pads = (await navigator.hid.getDevices()).filter(isPad), known = pads.find(d => d.productId !== EDGE) ?? pads[0];
    if (known) await this.open(known);
  }

  // Shows Chrome's device picker. Needs a real click.
  async request() {
    const [d] = await navigator.hid.requestDevice({ filters });
    if (d && d !== this.device) { if (d.productId !== EDGE) await this.close(); await this.open(d); }
    return !!this.device;
  }

  async open(d) {
    if (this.opening === d) return;
    if (d.productId === EDGE) { this.edge = d; this.onChange(); return; }
    this.edge = null; this.opening = d;
    try {
      if (!d.opened) await d.open();
      const family = familyOf(d.productId), details = family === 'ds5' ? await readDs5(d) : null, board = details ? details.board : await readBoard(d);
      if (this.opening !== d) return; // unplugged meanwhile
      Object.assign(this, { board, family, details });
      d.addEventListener('inputreport', this.listener);
      this.device = d; this.error = ''; this.bus = family === 'ds5' && isBluetooth(d) ? 'Bluetooth' : 'USB'; this.count = 0; this.rate = 0; this.windowStart = 0;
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
    const s = parseReport(e.reportId, e.data, this.family);
    if (!s) {
      if (e.reportId === 0x01 && !this.error) { this.error = 'The controller sends short reports (Bluetooth). Use a USB cable.'; this.onChange(); }
      return;
    }
    const t = e.timeStamp || performance.now();
    if (e.reportId === 0x11 || e.reportId === 0x31) this.bus = 'Bluetooth';
    if (t - this.windowStart >= 1000) { this.rate = t - this.windowStart < 2000 ? Math.round(this.count * 1000 / (t - this.windowStart)) : 0; this.windowStart = t; this.count = 0; }
    this.count++; this.lastReport = t;
    this.onSample(t, s);
  }

  get rateHz() { return this.device && performance.now() - this.lastReport < 1500 ? this.rate : 0; }

  info() {
    const d = this.device;
    return d && { name: d.productName || 'controller', family: this.family, model: MODELS[d.productId], board: this.board, pid: d.productId.toString(16).padStart(4, '0'), bus: this.bus, ...(this.details && { details: this.details }) };
  }
}
