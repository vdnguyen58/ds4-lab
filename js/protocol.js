// The guided test. Pure, no DOM: feed() gets every sample and returns the step marker to store with it, so prompts
// and countdowns run on the controller's own timestamps and keep working when the tab is in the background.

import { STEPS, stepById, marker } from './steps.js';
import { nv, dirOf, pressed, buttonsOf, TOUCH, restSpot } from './analysis.js';

const radius = (s, off) => Math.hypot(nv(s.v[off]), nv(s.v[off + 1]));
const untouched = s => !pressed(s.b).length && s.b[3] <= 20 && s.b[4] <= 20 && radius(s, 0) < 0.25 && radius(s, 2) < 0.25;

// A runner is called with (t, sample) and returns { prompt, detail, progress 0-1, countdown s, mark, done, restart }.
// mark: false keeps the sample out of the step (getting ready); restart: true starts a new attempt.

// What looks touched, in words. A drifting stick or a stuck button looks the same as a hand on the controller.
function touching(s, family) {
  const out = [];
  for (const [name, off] of [['LEFT stick', 0], ['RIGHT stick', 2]]) if (radius(s, off) >= 0.25) out.push(`${name} is ${Math.round(radius(s, off) * 100)}% off centre`);
  for (const [name, i] of [['L2', 3], ['R2', 4]]) if (s.b[i] > 20) out.push(`${name} reads ${s.b[i]}`);
  const held = pressed(s.b, 0, family).filter(b => !(b === 'L2' && s.b[3] > 20) && !(b === 'R2' && s.b[4] > 20));
  if (held.length) out.push(`${held.join(', ')} pressed`);
  return out.join('; ');
}

// Waits for a quiet controller, then records 5 s. A broken controller may never look quiet, so after GIVE_UP ms it is
// recorded as it is: that is the fault this step has to catch. From the third attempt on a touch no longer restarts it.
const GIVE_UP = 8000;
function handsOff(family, attempt = 0) {
  let quiet = null, start = null, first = null, asIs = attempt >= 2;
  return (t, s) => {
    first ??= t;
    const ok = untouched(s), why = ok ? '' : touching(s, family);
    if (start === null) {
      quiet = ok ? quiet ?? t : null;
      const giveUp = t - first >= GIVE_UP;
      if (!giveUp && (quiet === null || t - quiet < 1500)) return { mark: false, prompt: 'Put the controller down, hands off', detail: why && `${why}. If nobody is touching it, the test goes on in ${Math.ceil((GIVE_UP - (t - first)) / 1000)} s`, progress: 0 };
      start = t; asIs ||= giveUp;
    } else if (!ok && !asIs) return { restart: true, prompt: 'Put the controller down, hands off' };
    const left = 5000 - (t - start);
    return { prompt: 'Hands off', detail: why ? `Do not touch the controller. ${why}` : 'Do not touch the controller', countdown: Math.max(0, left / 1000), progress: 1 - left / 5000, done: left <= 0 };
  };
}

const FLICKS = [['R', 'RIGHT'], ['UR', 'UP-RIGHT'], ['U', 'UP'], ['UL', 'UP-LEFT'], ['L', 'LEFT'], ['DL', 'DOWN-LEFT'], ['D', 'DOWN'], ['DR', 'DOWN-RIGHT']];
// home: where the stick rests. Near there counts as let go, just like near centre.
function flicks(off, name, home = [0, 0]) {
  let i = 0, phase = 'push', since = 0, peak = 0, dir = '', note = '';
  return (t, s) => {
    const r = Math.min(radius(s, off), Math.hypot(nv(s.v[off]) - home[0], nv(s.v[off + 1]) - home[1]));
    if (phase !== 'out' && r > 0.5) { if (phase === 'pause') note = 'Wait a full second after letting go. '; phase = 'out'; peak = 0; }
    if (phase === 'out') {
      if (r > peak) { peak = r; dir = dirOf(nv(s.v[off]), nv(s.v[off + 1])); }
      if (r > 0.5) since = t;
      // Let go. A stick that hangs between 0.2 and 0.5 for 2 s is not coming back: go on.
      if (r <= 0.2 || t - since > 2000) { phase = 'pause'; since = t; }
    } else if (phase === 'pause' && t - since >= 1000) {
      phase = 'push';
      const at = FLICKS.findIndex(f => f[0] === dir), miss = (at - i + 8) % 8;
      if (miss === 0 || miss === 1 || miss === 7) { i++; note = ''; } else note = `That was ${FLICKS[at][1]}. `;
      if (i === 8) return { prompt: 'Done', progress: 1, done: true };
    }
    if (phase === 'pause') return { prompt: 'Wait...', detail: `${note}${i + 1} of 8`, countdown: Math.max(0, 1 - (t - since) / 1000), progress: i / 8 };
    return { prompt: `${name}: flick ${FLICKS[i][1]}`, detail: `${note}Push to the edge, then let go. ${i + 1} of 8`, progress: i / 8 };
  };
}

function circles(off, name) {
  let phase = 1, sum = 0, last = null, turnAt = null, turns = 0, slow = '';
  return (t, s) => {
    const x = nv(s.v[off]), y = nv(s.v[off + 1]);
    if (Math.hypot(x, y) > 0.5) {
      const a = Math.atan2(y, x); // y grows downwards, so the angle grows clockwise
      if (last !== null) { let d = a - last; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; sum = Math.max(0, sum + d * phase); }
      last = a; turnAt ??= t;
    } else last = null;
    if (sum >= 2 * Math.PI * (turns + 1)) { turns++; slow = t - turnAt < 1000 ? 'Slower, please. ' : ''; turnAt = t; }
    if (turns >= 2) { if (phase === -1) return { prompt: 'Done', progress: 1, done: true }; phase = -1; sum = 0; turns = 0; turnAt = null; }
    return { prompt: `${name}: circle ${phase === 1 ? 'CLOCKWISE' : 'COUNTER-CLOCKWISE'}`, detail: `${slow}Slowly, pressed against the edge. Turn ${turns + 1} of 2`, progress: (phase === 1 ? 0 : 0.5) + Math.min(1, sum / (4 * Math.PI)) / 2 };
  };
}

function sweeps(off, name) {
  const need = 2550; let n = 0; // samples past 0.6: the analysis needs 10 s at 250 Hz
  return (t, s) => {
    if (radius(s, off) >= 0.6) n++;
    return { prompt: `${name}: sweep along the edge`, detail: 'Hold it at the edge and sweep slowly back and forth, all the way round', countdown: Math.max(0, (need - n) / 250), progress: n / need, done: n >= need };
  };
}

function clicks(mask, name) {
  let n = 0, down = null, end = null;
  return (t, s) => {
    const on = !!(s.b[1] & mask);
    if (on && down === null) down = t;
    if (!on && down !== null) { if (t - down >= 25) { n++; if (n === 10) end = t; } down = null; }
    return { prompt: `Click ${name} slowly`, detail: `${Math.min(n, 10)} of 10`, progress: Math.min(1, n / 10), done: end !== null && !on && t - end >= 300 };
  };
}

const ELSEWHERE = ['L2', 'R2', 'L3', 'R3']; // these have their own steps
function buttons(family) {
  const OTHERS = buttonsOf(family).filter(b => !ELSEWHERE.includes(b));
  const n = Object.fromEntries(OTHERS.map(b => [b, 0])); let prev = null;
  return (t, s) => {
    const now = pressed(s.b, 0, family);
    if (prev) for (const b of now) if (b in n && !prev.includes(b)) n[b]++;
    prev = now;
    const left = OTHERS.filter(b => n[b] < 3), got = OTHERS.reduce((a, b) => a + Math.min(3, n[b]), 0);
    return { prompt: 'Press each button 3 times', detail: left.length ? 'Still needed: ' + left.map(b => `${b} ${3 - n[b]}`).join(', ') : 'Let go', progress: got / (3 * OTHERS.length), done: !left.length && !now.length };
  };
}

function triggers() {
  const n = [0, 0], down = [false, false];
  return (t, s) => {
    for (const i of [0, 1]) { const x = s.b[3 + i]; if (x >= 200) down[i] = true; else if (down[i] && x <= 20) { down[i] = false; n[i]++; } }
    const c = n.map(x => Math.min(3, x));
    return { prompt: 'Press L2 and R2 all the way', detail: `L2 ${c[0]} of 3, R2 ${c[1]} of 3. Let go fully each time`, progress: (c[0] + c[1]) / 6, done: c[0] === 3 && c[1] === 3 };
  };
}

function release() {
  let t0 = null;
  return t => {
    t0 ??= t;
    const left = 4500 - (t - t0); // 1.5 s to take the fingers away, then 3 s recorded
    return { mark: left <= 3000, prompt: 'Fingers OFF the triggers', detail: 'Keep them off until the countdown ends', countdown: Math.max(0, Math.min(3, left / 1000)), progress: Math.max(0, 1 - left / 3000), done: left <= 0 };
  };
}

function touchpad(family) {
  const got = { left: false, right: false, top: false, bottom: false, 'two fingers': false }, E = TOUCH[family];
  return (t, s) => {
    const [f, x, y] = s.tp;
    if (f & 1) { if (x <= E.left) got.left = true; if (x >= E.right) got.right = true; if (y <= E.top) got.top = true; if (y >= E.bottom) got.bottom = true; }
    if ((f & 3) === 3) got['two fingers'] = true;
    const left = Object.keys(got).filter(k => !got[k]);
    return { prompt: 'Touchpad: drag to all 4 edges, then 2 fingers', detail: left.length ? 'Still needed: ' + left.join(', ') : 'Let go', progress: 1 - left.length / 5, done: !left.length && !f };
  };
}

const RUNNERS = {
  A: handsOff, 'B-left': (f, a, spots) => flicks(0, 'LEFT stick', spots.left), 'B-right': (f, a, spots) => flicks(2, 'RIGHT stick', spots.right),
  'C-left': () => circles(0, 'LEFT stick'), 'C-right': () => circles(2, 'RIGHT stick'),
  'D-left': () => sweeps(0, 'LEFT stick'), 'D-right': () => sweeps(2, 'RIGHT stick'),
  'E-left': () => clicks(0x40, 'L3'), 'E-right': () => clicks(0x80, 'R3'),
  'F-buttons': buttons, 'F-triggers': triggers, 'F-release': release, G: touchpad,
};

export class Protocol {
  // onEvent(type, stepId, marker): 'start', 'done', 'skipped', 'restart' for steps, 'finished' for the whole run.
  constructor(onEvent = () => {}) { this.onEvent = onEvent; this.family = 'ds4'; this.reset(); }

  // Forget everything, for a new recording.
  reset() { this.queue = []; this.step = null; this.attempts = {}; this.outcome = {}; this.view = null; this.rest = []; this.drifts = {}; this.spots = {}; }

  get running() { return !!this.step; }
  get marker() { return this.step ? marker(this.step.code, this.attempts[this.step.id]) : 0; }

  start(ids = STEPS.map(s => s.id)) { this.queue = [...ids]; this.next(); }

  next() {
    let id = this.queue.shift();
    // A stick that is far off centre and has no steady rest spot has already failed, and has nothing to flick back to.
    while (id?.startsWith('B-') && this.drifts[id.slice(2)]) { this.outcome[id] = 'skipped'; id = this.queue.shift(); }
    if (!id) { this.step = null; this.view = null; this.onEvent('finished'); return; }
    this.begin(id);
  }

  begin(id, type = 'start') {
    this.step = stepById(id);
    this.attempts[id] = (this.attempts[id] ?? -1) + 1;
    if (id === 'A') this.rest = [];
    this.run = RUNNERS[id](this.family, this.attempts[id], this.spots);
    this.view = { prompt: this.step.title, detail: '', progress: 0 };
    this.onEvent(type, id, this.marker);
  }

  feed(t, s) {
    if (!this.step) return 0;
    const id = this.step.id, m = this.marker, v = this.run(t, s);
    if (v.restart) { this.onEvent('skipped', id, m); this.begin(id, 'restart'); this.view.prompt = v.prompt; return 0; }
    this.view = v;
    if (id === 'A' && v.mark !== false) this.rest.push(s.v);
    if (id === 'A' && v.done) for (const [side, off] of [['left', 0], ['right', 2]]) {
      const spot = restSpot(this.rest.map(v => v[off]), this.rest.map(v => v[off + 1]));
      this.drifts[side] = !spot.canFlick; this.spots[side] = spot.steady ? [spot.x, spot.y] : undefined;
    }
    if (v.done) { this.outcome[id] = 'done'; this.onEvent('done', id, m); this.next(); }
    return v.mark === false ? 0 : m;
  }

  skip() {
    if (!this.step) return;
    const id = this.step.id;
    if (this.outcome[id] !== 'done') this.outcome[id] = 'skipped';
    this.onEvent('skipped', id, this.marker); this.next();
  }

  // Redo the current step, or go to another one and come back.
  redo(id = this.step?.id) {
    if (!stepById(id)) throw new Error('Unknown step: ' + id);
    if (this.step) {
      this.onEvent('skipped', this.step.id, this.marker);
      if (id !== this.step.id) this.queue.unshift(this.step.id);
      this.queue = this.queue.filter(q => q !== id);
    }
    this.begin(id);
  }

  cancel() { if (this.step) this.onEvent('skipped', this.step.id, this.marker); this.queue = []; this.step = null; this.view = null; }

  current() {
    if (!this.step) return { running: false };
    const { prompt, detail = '', progress = 0, countdown = null } = this.view, i = STEPS.indexOf(this.step);
    return { running: true, id: this.step.id, title: this.step.title, number: i + 1, of: STEPS.length, attempt: this.attempts[this.step.id] + 1, prompt, detail,
      percent: Math.round(Math.max(0, Math.min(1, progress)) * 100), countdown: countdown === null ? null : Math.round(countdown * 10) / 10 };
  }
}
