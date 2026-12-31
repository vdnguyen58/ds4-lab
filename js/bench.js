// The controllers of the battery rundown: opens every DS4 it may use, keeps the load going, saves the logs, keeps the
// screen on and beeps. While it is on, it has the controllers for itself (see Controller.pause in hid.js).
import { SONY, MODELS, batteryOf, familyOf, parseReport } from './parser.js';
import { filters } from './hid.js';
import { isDs4Bluetooth, readBoard, readUnitKey } from './ds4.js';
import { packed, loadBytes, outputBytes } from './outputs.js';
import { LIMITS, DEFAULTS, Run, Shake, newRun, active, refusal, prompt, checkSettings, checkAh, baselineOf } from './rundown.js';

const SAVE_EVERY = 2000;
const isDs4 = d => d.vendorId === SONY && d.productId in MODELS && familyOf(d.productId) === 'ds4' && MODELS[d.productId].startsWith('V');

export class Bench {
  constructor({ store, onChange = () => {}, onProblem = () => {}, now = Date.now, idles = /Mac/.test(globalThis.navigator?.platform ?? '') }) {
    Object.assign(this, { store, onChange, onProblem, now, idles, on: false, settings: { ...DEFAULTS }, baselines: {}, fullAt: {}, list: [], runs: new Map(), pads: new Map(), opening: new Set(), queued: new Set(), numbers: 0, saving: Promise.resolve(), lock: null, sound: null, beeps: new Map(), lastTick: null });
    this.connect = e => { if (isDs4(e.device)) this.attach(e.device); };
    this.disconnect = e => this.detach(e.device);
  }

  async load() {
    this.settings = { ...DEFAULTS, ...await this.store.setting('rundown') }; this.baselines = await this.store.setting('baselines') ?? {}; this.fullAt = await this.store.setting('fullAt') ?? {};
    this.list = await this.store.rundowns();
    for (const rec of this.list) if (active(rec)) this.runs.set(rec.id, this.watch(rec));
    return this.runs.size > 0;
  }

  watch(rec) { return new Run(rec, () => { this.save(rec);
    if (rec.phase === 'run' && rec.key) { delete this.fullAt[rec.key]; this.store.putSetting('fullAt', this.fullAt).catch(() => {}); } // it is no longer full
    if (['full', 'empty'].includes(rec.phase) || (rec.phase === 'done' && rec.times.refilled && rec.ah === null)) this.startBeeps(rec); else this.beeps.delete(rec.id); this.keepAwake(); this.onChange(); }); }

  // ---------- controllers ----------
  async enter() {
    if (this.on) return; this.on = true;
    navigator.hid.addEventListener('connect', this.connect); navigator.hid.addEventListener('disconnect', this.disconnect);
    this.timer = setInterval(() => this.tick(), 1000); this.lastTick = this.now(); this.keepAwake();
    await Promise.all((await navigator.hid.getDevices()).filter(isDs4).map(d => this.attach(d)));
    this.onChange();
  }

  leave() {
    if (this.running.length) throw new Error('A rundown is still going. Stop it first.');
    this.on = false; clearInterval(this.timer);
    navigator.hid.removeEventListener('connect', this.connect); navigator.hid.removeEventListener('disconnect', this.disconnect);
    for (const pad of this.pads.values()) pad.d.removeEventListener('inputreport', pad.listener);
    this.pads.clear(); this.keepAwake(); this.onChange();
  }

  get running() { return [...this.runs.values()].filter(r => active(r.rec)); }

  // Shows Chrome's device picker. Needs a real click.
  async request() { for (const d of await navigator.hid.requestDevice({ filters })) { if (!isDs4(d)) throw new Error('The battery rundown works with a DS4 only, for now.'); await this.attach(d); } }

  async attach(d) {
    if (!this.on || this.pads.has(d) || this.opening.has(d)) return;
    this.opening.add(d);
    const pad = { d, id: 0, model: MODELS[d.productId], board: '', bus: null, key: null, ready: false, level: null, cable: null, run: null, shake: new Shake(), tried: -Infinity, busy: false, failed: '', seen: null, input: this.now() };
    pad.listener = e => this.report(pad, e);
    try {
      if (!d.opened) await d.open();
      d.addEventListener('inputreport', pad.listener);
      pad.bus = isDs4Bluetooth(d) ? 'Bluetooth' : 'USB';
      pad.key = await readUnitKey(d, pad.bus); pad.board = await readBoard(d);
      if (!this.on || !this.opening.has(d)) { d.removeEventListener('inputreport', pad.listener); return; } // gone meanwhile
      pad.id = ++this.numbers; pad.ready = true; this.pads.set(d, pad); this.bind(pad);
      // Still only short reports: any output makes the controller send full ones.
      if (pad.bus === 'Bluetooth' && pad.level === null) setTimeout(() => { if (this.pads.get(d) === pad && pad.level === null) this.send(pad, outputBytes('ds4', 'off')); }, 1500);
    } catch (e) { d.removeEventListener('inputreport', pad.listener); this.onProblem(`Could not open the controller: ${e.message}`); } finally { this.opening.delete(d); }
    this.onChange();
  }

  detach(d) {
    this.opening.delete(d);
    const pad = this.pads.get(d); if (!pad) return;
    this.pads.delete(d); d.removeEventListener('inputreport', pad.listener);
    if (pad.run && pad.bus === 'Bluetooth') pad.run.lost(this.now());
    if (pad.run) this.save(pad.run.rec);
    this.onChange();
  }

  padsOf(run) { return [...this.pads.values()].filter(p => p.run === run); }

  // Finds the run this controller belongs to: the same unit, or, when it cannot be told apart, the only one that waits for this model.
  bind(pad) {
    const free = this.running.filter(r => r.rec.model === pad.model && !this.padsOf(r).some(p => p.bus === pad.bus));
    let run = pad.key && free.find(r => r.rec.key === pad.key);
    if (!run) { const maybe = free.filter(r => !this.padsOf(r).length && (!r.rec.key || !pad.key)); if (maybe.length === 1) { run = maybe[0]; run.note(`matched by model only, the ${pad.model} could not be identified`); } }
    if (run) { pad.run = run; pad.shake.clear(); }
  }

  report(pad, e) {
    const b = batteryOf(e.reportId, e.data); if (!b) return;
    const t = this.now(); if (e.reportId === 0x11) pad.bus = 'Bluetooth';
    const at = e.reportId === 0x11 ? 2 : 0, u = i => e.data.getUint8(at + i);
    // What the Mac takes for use: a button that changes, or L2 or R2 that moves, also when a rubber band holds it and the
    // motors shake it. Not the vibration alone, nor a button that is just held.
    const buttons = u(4) << 16 | u(5) << 8 | u(6) & 3, was = pad.was;
    if (!was || was.buttons !== buttons || Math.abs(was.l2 - u(7)) > 1 || Math.abs(was.r2 - u(8)) > 1) { pad.was = { buttons, l2: u(7), r2: u(8) }; pad.input = t; }
    Object.assign(pad, b); pad.seen = t; this.noteFull(pad, t); if (!pad.ready || !pad.run) return;
    const { run } = pad, before = run.rec.phase, moved = run.rec.phase === 'run' ? pad.shake.push(parseReport(e.reportId, e.data).m) : null;
    if (this.idles && pad.bus === 'Bluetooth') run.touched(pad.input);
    run.feed(t, b, pad.bus, moved);
    if (before === 'run' && run.rec.phase !== 'run') { this.unload(pad); if (!active(run.rec)) this.release(run); return; }
    if (run.rec.phase === 'run' && pad.bus === 'Bluetooth') this.push(pad, t);
    if (t - (run.savedAt ?? 0) >= SAVE_EVERY) this.save(run.rec, run);
    if (!active(run.rec)) this.release(run);
  }

  // Remembers, also across a reload, when each unit last said "full" with the cable in.
  noteFull(pad, t) { if (pad.key && pad.cable && pad.level === 11 && t - (this.fullAt[pad.key] ?? 0) >= 10000) { this.fullAt[pad.key] = t; this.store.putSetting('fullAt', this.fullAt).catch(() => {}); } }
  wasFull(pad) { const at = this.fullAt[pad.key]; return at && this.now() - at < LIMITS.fresh ? at : null; }

  // The load, from the input reports: they keep coming when the tab is hidden, where timers are slowed down.
  push(pad, t) {
    if (pad.busy || t - pad.tried < LIMITS.resend) return;
    pad.tried = t; pad.busy = true;
    this.send(pad, loadBytes(pad.run.rec.load)).then(ok => { pad.busy = false; if (ok) pad.run?.sent(this.now()); });
  }
  async send(pad, bytes) {
    try { await pad.d.sendReport(...packed('ds4', pad.bus, bytes)); pad.failed = ''; return true; } catch (e) { pad.failed = e.message; return false; }
  }
  // Load off. It waits for a send that is still under way, so that this one is the last.
  async unload(pad) { for (let i = 0; i < 20 && pad.busy; i++) await new Promise(ok => setTimeout(ok, 50)); pad.tried = -Infinity; await this.send(pad, outputBytes('ds4', 'off')); }

  release(run) { for (const pad of this.padsOf(run)) pad.run = null; this.save(run.rec); this.onChange(); }

  // ---------- runs ----------
  pick(id) {
    const all = [...this.pads.values()].filter(p => !p.run);
    if (id !== undefined && id !== null) { const pad = [...this.pads.values()].find(p => p.id === Number(id)); if (!pad) throw new Error(`No controller ${id} is connected.`); if (pad.run) throw new Error(`Controller ${id} already has a rundown.`); return pad; }
    if (!all.length) throw new Error(this.pads.size ? 'Every connected controller already has a rundown.' : 'Connect a DS4 first.');
    if (all.length > 1) throw new Error(`More than one controller is connected. Name one: ${all.map(p => `${p.id} (${p.model}, ${p.bus})`).join(', ')}.`);
    return all[0];
  }

  async start(id, { charge = false, label = '' } = {}) {
    const pad = this.pick(id), why = refusal(pad.seen !== null && this.now() - pad.seen < 3000 ? pad : { level: null }, charge, !!this.wasFull(pad)); if (why) throw new Error(why);
    const { motors, color } = this.settings, rec = newRun({ model: pad.model, board: pad.board, key: pad.key, label, load: { motors, color }, charge, fullAt: this.wasFull(pad) }, this.now());
    loadBytes(rec.load); this.makeSound();
    const run = this.watch(rec); pad.run = run; // taken, so that a second click does not start another one
    try { rec.id = await this.store.putRundown(rec); } catch (e) { pad.run = null; throw e; }
    this.runs.set(rec.id, run); this.list.push(rec); pad.shake.clear(); this.keepAwake(); this.onChange();
    return rec;
  }

  find(id) {
    if (id === undefined || id === null) { const all = this.running; if (all.length > 1) throw new Error(`More than one rundown is going. Name one: ${all.map(r => r.rec.id).join(', ')}.`); if (!all.length) throw new Error('No rundown is going.'); return all[0]; }
    const run = this.runs.get(Number(id)); if (!run || !active(run.rec)) throw new Error(`Rundown ${id} is not going.`); return run;
  }
  async stop(id) {
    const run = this.find(id), pads = this.padsOf(run), loaded = run.rec.phase === 'run'; run.stop(this.now());
    if (loaded) await Promise.all(pads.map(p => this.unload(p)));
    this.release(run); await this.saving; return run.rec;
  }

  record(id) {
    const rec = id === undefined || id === null ? this.running.at(-1)?.rec ?? this.list.at(-1) : this.list.find(r => r.id === Number(id));
    if (!rec) throw new Error(id === undefined || id === null ? 'No rundown yet.' : `No rundown ${id}.`); return rec;
  }
  async setAh(id, ah) { const rec = this.record(id); if (!rec.times.empty) throw new Error('Enter the Ah after the battery was run empty.'); rec.ah = checkAh(ah); this.beeps.delete(rec.id); const b = this.baselines[rec.model]; if (b?.id === rec.id) { b.ah = rec.ah; await this.store.putSetting('baselines', this.baselines); } await this.save(rec); this.onChange(); return rec; }
  async setBaseline(id) { const rec = this.record(id); const base = baselineOf(rec); this.baselines = { ...this.baselines, [rec.model]: base }; await this.store.putSetting('baselines', this.baselines); this.onChange(); return base; }
  async set(change) {
    const next = checkSettings({ ...this.settings, ...Object.fromEntries(Object.entries(change).filter(([k]) => k in DEFAULTS)) }); loadBytes(next);
    await this.store.putSetting('rundown', next); this.settings = next; this.onChange(); return next;
  }
  async remove(id) { const rec = this.record(id); if (active(rec)) throw new Error('Stop this rundown first.'); await this.store.deleteRundown(rec.id); this.list = this.list.filter(r => r !== rec); this.runs.delete(rec.id); this.beeps.delete(rec.id); this.onChange(); }

  save(rec, run = this.runs.get(rec.id)) {
    if (!rec.id) return this.saving; if (run) run.savedAt = this.now();
    if (this.queued.has(rec.id)) return this.saving; // the save that waits will take this state along
    this.queued.add(rec.id);
    return this.saving = this.saving.then(() => { this.queued.delete(rec.id); return this.store.putRundown(rec); }).catch(e => this.onProblem(`Saving the rundown failed: ${e.message}. Keep this page open.`));
  }

  // ---------- once a second ----------
  tick() {
    const t = this.now(), away = t - this.lastTick; this.lastTick = t;
    // A hidden tab without a controller may get only one tick a minute.
    if (away > 90000) for (const run of this.runs.values()) run.slept(t - away);
    // After a reload, a controller that is not there any more.
    for (const run of this.running) if (run.rec.phase === 'run' && !this.padsOf(run).length && t - run.rec.lastSeen > LIMITS.end) { run.lost(t); this.save(run.rec); }
    for (const [id, b] of this.beeps) if (t >= b.next) { b.next = t + 60000; if (++b.count > 10) this.beeps.delete(id); else this.beep(); }
    for (const run of this.running) if (run.rec.phase === 'run' && this.idle(run, t) >= LIMITS.idleWarn && t - (run.asked ?? 0) >= 60000) { run.asked = t; this.beep(); }
    this.keepAwake(); this.onChange();
  }

  idle(run, t = this.now()) { return this.idles && run.rec.lastInput ? t - run.rec.lastInput : 0; }

  // ---------- screen and sound ----------
  async keepAwake() {
    const want = this.on && this.running.length > 0;
    if (!want) { this.lock?.release().catch(() => {}); this.lock = null; return; }
    if (this.lock || this.locking || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
    this.locking = true;
    try { const lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { if (this.lock === lock) this.lock = null; }); this.lock = lock; } catch { /* the page shows that the screen may turn off */ }
    this.locking = false;
  }
  visibility() { if (this.leaving) return; if (document.visibilityState === 'hidden') for (const { rec } of this.running) if (rec.phase === 'run') { rec.hidden++; this.save(rec); } this.keepAwake(); this.onChange(); }

  // Chrome allows sound only after a click on the page.
  makeSound() { try { this.sound ??= new AudioContext(); this.sound.resume().catch(() => {}); } catch { /* no sound */ } }
  startBeeps(rec) { this.beeps.set(rec.id, { next: this.now() + 60000, count: 1 }); this.beep(); }
  beep() {
    const c = this.sound; if (c?.state !== 'running') return;
    for (let i = 0; i < 3; i++) { const o = c.createOscillator(), g = c.createGain(), at = c.currentTime + i * 0.35; o.frequency.value = 880; g.gain.value = 0.25; o.connect(g).connect(c.destination); o.start(at); o.stop(at + 0.2); }
  }

  status() {
    const warnings = [];
    if (this.running.length) {
      if (document.visibilityState === 'hidden') warnings.push('This tab is hidden. Bring it to the front, or the computer may go to sleep');
      else if (!this.lock) warnings.push('The screen may turn off and the computer may go to sleep. Turn sleep off in the system settings');
      if (this.sound?.state !== 'running') warnings.push('No beep: click anywhere on this page to allow sound');
      for (const run of this.running) if (run.rec.phase === 'run') {
        if (run.shake !== null && run.shake < LIMITS.still) warnings.push(`Rundown ${run.rec.id}: the motion sensor feels no vibration`);
        const pad = this.padsOf(run)[0]; if (pad?.failed) warnings.push(`Rundown ${run.rec.id}: the load could not be sent (${pad.failed})`);
      }
    }
    return { on: this.on, idles: this.idles, screenKeptOn: !!this.lock, tabHidden: document.visibilityState === 'hidden', warnings, settings: this.settings,
      controllers: [...this.pads.values()].map(p => ({ id: p.id, model: p.model, board: p.board, bus: p.bus, level: p.level, cable: p.cable, identified: !!p.key, rundown: p.run?.rec.id ?? null })),
      rundowns: this.running.map(r => ({ id: r.rec.id, label: r.rec.label, model: r.rec.model, phase: r.rec.phase, prompt: prompt(r.rec, this.padsOf(r).length > 0, this.idle(r)), level: r.rec.level, vibration: r.rec.phase === 'run' ? r.shake : null, steps: r.rec.steps.length, gaps: r.rec.gaps.length })) };
  }
}
