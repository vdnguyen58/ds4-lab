// WebHID connection. It listens to input reports, reads the board model (DS4) or the controller info (DS5, see ds5.js),
// and plays the outputs of outputs.js during the test. It never stores anything in the controller.
import { SONY, MODELS, EDGE, familyOf, parseReport } from './parser.js';
import { readBoard, readUnitKey, isDs4Bluetooth } from './ds4.js';
import { readDs5, isBluetooth, ASK } from './ds5.js';
import { packed, outputBytes, TONE, ds4Tone } from './outputs.js';

export const EDGE_MESSAGE = 'This is a DualSense Edge, the pro version of the DS5 with back buttons and swappable stick modules. It is not supported yet, so it cannot be tested here. Nothing was sent to it.';

const SHORT_REPORTS = 'The controller sends short reports (Bluetooth). Use a USB cable.';
export const filters = Object.keys(MODELS).map(pid => ({ vendorId: SONY, productId: Number(pid) }));
const isPad = d => d.vendorId === SONY && d.productId in MODELS;

export class Controller {
  constructor({ onSample, onChange, onProblem = () => {}, onTone = () => {}, tone = ds4Tone }) {
    Object.assign(this, { onSample, onChange, onProblem, onTone, tone, device: null, opening: null, edge: null, family: 'ds4', details: null, board: '', bus: 'USB', error: '', paused: false, supported: 'hid' in navigator });
    this.count = 0; this.windowStart = 0; this.rate = 0; this.lastReport = -1e9;
    this.playing = 'off'; this.stopTone = null; this.tones = 0; this.outputs = Promise.resolve();
    this.listener = e => this.report(e);
  }

  // Reopen a controller that already has permission, now and whenever one is plugged in.
  async init() {
    if (!this.supported) { this.error = 'This browser has no WebHID. Use Chrome on a computer.'; this.onChange(); return; }
    navigator.hid.addEventListener('connect', e => { if (!this.device && isPad(e.device)) this.open(e.device); });
    navigator.hid.addEventListener('disconnect', e => { if (e.device === this.opening) this.opening = null; if (e.device === this.edge) { this.edge = null; this.onChange(); } if (e.device === this.device) this.lost(); });
    await this.find();
  }

  async find() {
    const pads = (await navigator.hid.getDevices()).filter(isPad), known = pads.find(d => d.productId !== EDGE) ?? pads[0];
    if (known) await this.open(known);
  }

  // Shows Chrome's device picker. Needs a real click.
  async request() {
    const [d] = await navigator.hid.requestDevice({ filters });
    if (d && d !== this.device) { if (d.productId !== EDGE) await this.close(); await this.open(d); }
    return !!this.device;
  }

  // The battery rundown takes over the controllers: let go of this one, but leave it open.
  async pause() { this.paused = true; this.opening = null; try { await this.output('off'); } catch { /* it may be gone */ } if (this.device) this.lost(); }
  async resume() { this.paused = false; if (this.supported) await this.find(); }

  async open(d) {
    if (this.paused || this.opening === d) return;
    if (d.productId === EDGE) { this.edge = d; this.onChange(); return; }
    this.edge = null; this.opening = d;
    try {
      if (!d.opened) await d.open();
      const family = familyOf(d.productId), bus = (family === 'ds5' ? isBluetooth(d) : isDs4Bluetooth(d)) ? 'Bluetooth' : 'USB';
      const details = family === 'ds5' ? await readDs5(d) : null, board = details ? details.board : await readBoard(d);
      if (family === 'ds4' && bus === 'Bluetooth') await readUnitKey(d, bus); // for the full reports
      if (this.opening !== d) return; // unplugged meanwhile
      Object.assign(this, { board, family, details });
      d.addEventListener('inputreport', this.listener);
      this.device = d; this.error = ''; this.bus = bus; this.count = 0; this.rate = 0; this.windowStart = 0;
    } catch (e) { this.error = `Could not open the controller: ${e.message}`; }
    this.opening = null; this.onChange();
  }

  async close() {
    const d = this.device; if (!d) return;
    try { await this.output('off'); } catch { /* it is being closed anyway */ }
    if (this.device !== d) return;
    this.lost();
    await d.close();
  }

  // Plays one output of outputs.js until the next one. One at a time and in order, so 'off' is always the last word.
  output(name) {
    const run = this.outputs.then(() => this.play(name));
    this.outputs = run.catch(() => {});
    return run;
  }

  async play(name) {
    const d = this.device; if (!d || name === this.playing) return;
    if (this.bus !== 'USB' && (this.family === 'ds5' || name === 'tone')) throw new Error(this.family === 'ds5' ? 'Vibration, lights and sound need a USB cable.' : 'Sound needs a USB cable.');
    clearTimeout(this.quiet);
    this.tones++;
    if (this.playing === 'tone') { this.stopTone?.(); this.stopTone = null; if (this.family === 'ds5') await this.audio('stop'); }
    if (name === 'tone' && this.details?.clone) { await this.play('off'); this.onTone('possible clone, so no tone was sent'); throw new Error('No tone: this may be a clone, and those can block when asked.'); }
    this.playing = name;
    await d.sendReport(...packed(this.family, this.bus, outputBytes(this.family, name)));
    if (name === 'tone') { if (this.family === 'ds5') { this.onTone('the controller refused the tone'); await this.audio('route'); await this.audio('start'); this.onTone(''); } else this.startTone(); }
    if (['heavy', 'light', 'tone'].includes(name)) this.quiet = setTimeout(() => { if (this.playing === name) this.output('off').catch(() => {}); }, 4000); // whatever happens to the page
  }

  // Not waited for: Chrome may be asking for permission, and 'off' must never wait behind that.
  // onTone gets what became of the latest tone: a reason why it did not play, or nothing when it did.
  startTone() {
    const mine = this.latest = this.tones;
    this.onTone('the tone started too late');
    this.tone().then(stop => { if (mine === this.tones) { this.stopTone = stop; this.onTone(''); } else stop(); },
      e => { if (!this.device) return; if (mine === this.latest) this.onTone(e.short ?? 'the tone could not be played'); this.onProblem(e.message); });
  }

  audio(what) { const command = new Uint8Array(63); command.set(TONE[what]); return this.device.sendFeatureReport(ASK, command); }

  lost() {
    this.tones++; clearTimeout(this.quiet); this.stopTone?.(); this.stopTone = null; this.playing = 'off';
    this.device.removeEventListener('inputreport', this.listener);
    this.device = null; this.rate = 0; this.onChange();
  }

  report(e) {
    const s = parseReport(e.reportId, e.data, this.family);
    if (!s) {
      if (e.reportId === 0x01 && !this.error) { this.error = SHORT_REPORTS; this.onChange(); }
      return;
    }
    if (this.error === SHORT_REPORTS) { this.error = ''; this.onChange(); }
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
