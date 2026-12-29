// Raw samples of one session in growable typed arrays. Pure, no DOM.

const FIELDS = { t: [Float64Array, 1], v: [Uint8Array, 4], b: [Uint8Array, 5], tp: [Uint16Array, 3], step: [Uint16Array, 1], m: [Int16Array, 6] };

export class Recording {
  constructor(capacity = 16384) {
    this.n = 0;
    this.capacity = capacity;
    this.family = 'ds4'; // or 'ds5': which buttons and touchpad size the analysis expects
    this.model = undefined; // 'V1' or 'V2' for a DS4: only a V2 is a USB sound card
    this.skipped = []; // markers of step attempts that were skipped or disturbed; the analysis prefers other attempts
    this.motion = false; // recordings from before the motion test have no motion data
    this.answers = {};   // what the person saw, felt and heard: { vibrationLeft: true, ... }
    for (const [f, [Type, w]] of Object.entries(FIELDS)) this[f] = new Type(capacity * w);
  }

  grow(min) {
    while (this.capacity < min) this.capacity *= 2;
    for (const [f, [Type, w]] of Object.entries(FIELDS)) { const a = new Type(this.capacity * w); a.set(this[f]); this[f] = a; }
  }

  push(t, s, step = 0) {
    const j = this.n;
    if (j === this.capacity) this.grow(j + 1);
    this.t[j] = t; this.step[j] = step;
    for (let a = 0; a < 4; a++) this.v[j * 4 + a] = s.v[a];
    for (let a = 0; a < 5; a++) this.b[j * 5 + a] = s.b[a];
    for (let a = 0; a < 3; a++) this.tp[j * 3 + a] = s.tp[a];
    if (s.m) { this.motion = true; for (let a = 0; a < 6; a++) this.m[j * 6 + a] = s.m[a]; }
    this.n++;
  }

  slice(from, to) {
    const c = { n: to - from };
    for (const [f, [, w]] of Object.entries(FIELDS)) if (f !== 'm' || this.motion) c[f] = this[f].slice(from * w, to * w);
    return c;
  }

  append(c) {
    if (this.n + c.n > this.capacity) this.grow(this.n + c.n);
    for (const [f, [, w]] of Object.entries(FIELDS)) if (c[f]) this[f].set(c[f], this.n * w);
    if (c.m) this.motion = true;
    this.n += c.n;
  }
}
