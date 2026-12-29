// Records the current session in memory and saves it as it goes, about once a second.
import { Recording } from './recording.js';

const SAVE_EVERY = 250; // samples

export class Recorder {
  constructor(store, onError = () => {}) { Object.assign(this, { store, onError, active: false, rec: null, meta: null, saved: 0, chain: Promise.resolve() }); }

  async start(label, device) {
    const meta = { label, startedAt: new Date().toISOString(), endedAt: null, device, n: 0, skipped: [], answers: {} };
    meta.id = await this.store.create(meta);
    Object.assign(this, { meta, rec: Object.assign(new Recording(), { family: device?.family ?? 'ds4', model: device?.model }), saved: 0, shift: 0, joining: false, active: true });
  }

  // Continue the session that was just stopped, for redoing a step. The pause is taken out of the timestamps, so the
  // analysis does not see it as another controller.
  resume() { this.meta.endedAt = null; this.joining = true; this.active = true; }

  push(t, s, step) {
    const { rec } = this;
    if (this.joining) { this.joining = false; this.shift = rec.n ? rec.t[rec.n - 1] + 4 - t : 0; }
    rec.push(t + this.shift, s, step);
    if (rec.n - this.saved >= SAVE_EVERY) this.flush();
  }

  flush() {
    const { rec, meta, saved: from } = this; if (!meta) return this.chain;
    meta.n = this.saved = rec.n; meta.skipped = [...rec.skipped]; meta.answers = { ...rec.answers };
    const copy = structuredClone(meta), chunk = rec.n > from ? rec.slice(from, rec.n) : null;
    return this.chain = this.chain.then(() => this.store.save(copy, chunk, from)).catch(e => {
      if (this.rec === rec) this.saved = Math.min(this.saved, from); // save these samples again with the next ones
      this.onError(e);
    });
  }

  stop() { this.active = false; this.meta.endedAt = new Date().toISOString(); return this.flush(); }
}
