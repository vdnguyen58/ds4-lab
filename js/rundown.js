// Battery rundown: how long a full controller lasts under a fixed load. Pure, no DOM: feed() gets every battery reading.
// All times are wall clock (ms since 1970), because a run goes on through page reloads.
//
// Phases: charge (cable in, until the controller says full), full (waiting for Bluetooth without the cable), run (the
// load is on), empty (it switched off), recharge, done. stopped: ended before it was empty.

export const LIMITS = {
  gap: 5000,       // ms without a reading while running: the run is invalid
  end: 30000,      // ms until the computer notices that a controller is off. That silence is no gap
  hold: 5000,      // ms a lower level has to stay to count as a step
  sure: 3000,      // ms "full" or "cable in" has to stay
  resend: 2000,    // ms between two sends of the load
  loadGap: 10000,  // ms without a successful send: the load may have stopped
  still: 0.03,     // g. A DS4 lying still reads 0.002 to 0.008, with a motor running 0.13 or more (#17, #19 and a V2 over Bluetooth)
  fresh: 900000,   // ms that "full", seen with the cable in, stays good for a start
  idle: 900000,    // ms without a button after which macOS switches a Bluetooth controller off (measured twice: 900 s)
  idleWarn: 720000, // ms without a button press from which the page asks for one
  low: 2,          // an end at a higher level than this looks more like a lost connection than an empty battery
};
export const DEFAULTS = { motors: 128, color: 'white', ok: 80, worn: 60 };
const FULL = 11, MINUTE = 60000;
const clean = s => String(s).replace(/[=&?]/g, ' ');

export function newRun({ model, board, key, label = '', load, charge, fullAt = null }, t) {
  return { label: clean(label).trim(), family: 'ds4', model, board, key, load: { ...load }, phase: charge ? 'charge' : 'full', createdAt: t, times: charge ? { chargeStart: t } : fullAt ? { full: fullAt } : {}, fullSeen: charge ? null : fullAt, log: [], steps: [], gaps: [], events: [], problems: [], notes: [], ah: null, lastSeen: null, lastSent: null, level: null, hidden: 0 };
}

export const active = rec => ['charge', 'full', 'run', 'empty', 'recharge'].includes(rec.phase);

// Why a run cannot start now, or nothing. pad: { bus, level, cable }. wasFull: it said "full" on the cable a short while ago.
// "Full" on the cable is what counts. A V2 that was full there (11, and 0.04 A of charging current) read 8 or 9 without it.
export function refusal({ bus, level, cable }, charge = false, wasFull = false) {
  if (level === null || level === undefined) return 'No battery level from the controller yet. Wait a moment and try again.';
  if (charge) return cable ? '' : 'The cable is not plugged in. Plug it in to charge first, or press Start when the battery is full.';
  if (cable && level === FULL) return 'It is full, but the cable is plugged in. Click "Charge first, then start by itself", then unplug it and press PS.';
  if (bus === 'USB') return 'The controller is connected by USB, and the test has to run on battery. Unplug it and press PS to connect by Bluetooth, or use "Charge first".';
  if (cable) return 'The cable is plugged in, and the test has to run on battery. Unplug it, or use "Charge first".';
  if (level < 10 && !wasFull) return `The battery reads about ${level * 10}% without the cable. A full one can read that too, above all a worn one, so the page has to see it full first: plug it in, click "Charge first, then start by itself", unplug it at the beep and press PS within 15 minutes.`;
  return '';
}

export class Run {
  // onEvent(name): 'phase' after each change of phase.
  constructor(rec, onEvent = () => {}) { this.rec = rec; this.onEvent = onEvent; this.since = {}; this.shake = null; }

  to(phase, name, t) { const { rec } = this; rec.phase = phase; if (name) rec.times[name] = t; this.since = {}; this.lastRow = null; this.onEvent('phase'); }
  problem(text) { if (!this.rec.problems.includes(text)) this.rec.problems.push(text); }
  note(text) { if (!this.rec.notes.includes(text)) this.rec.notes.push(text); }
  // True once a condition has held for ms.
  held(name, on, t, ms) { if (!on) { delete this.since[name]; return false; } this.since[name] ??= t; return t - this.since[name] >= ms; }

  feed(t, { level, cable }, bus, shake = null) {
    const { rec } = this; if (!active(rec)) return;
    const silent = rec.lastSeen === null ? 0 : t - rec.lastSeen;
    if (silent > LIMITS.gap && ['charge', 'run', 'recharge'].includes(rec.phase)) rec.gaps.push({ from: rec.lastSeen, to: t, phase: rec.phase });
    if (silent > LIMITS.gap) this.since = {};
    const seen = rec.lastSeen; rec.lastSeen = t; rec.level = level; rec.cable = cable; if (shake !== null) this.shake = shake;
    this[rec.phase](t, level, cable, bus, seen);
    if (!active(rec)) return;
    if (this.lastRow === null || this.lastRow === undefined) this.lastRow = rec.log.at(-1)?.phase === rec.phase ? rec.log.at(-1).t : -Infinity;
    if (t - this.lastRow >= MINUTE) this.row(t);
  }

  row(t) { const { rec } = this; rec.log.push({ t, phase: rec.phase, level: rec.level, cable: rec.cable, shake: rec.phase === 'run' ? this.shake : null }); this.lastRow = t; }

  charge(t, level, cable) {
    const { rec } = this; rec.chargeError = cable && level >= 14;
    if (this.held('full', cable && level === FULL, t, LIMITS.sure)) { rec.fullSeen = t; this.to('full', 'full', this.since.full); }
  }

  full(t, level, cable, bus) {
    if (cable && level === FULL) this.rec.fullSeen = t;
    if (bus !== 'Bluetooth' || cable) return;
    // The controller said "full" on the cable just before; a worn battery may read much less as soon as it is unplugged.
    if (level < 10 && (!this.rec.fullSeen || t - this.rec.fullSeen > LIMITS.fresh)) { this.note(`it connected at about ${level * 10}%, too long after it was full, and was charged again`); this.to('charge', null, t); return; }
    if (level < 10) this.note(`full on the cable, but about ${level * 10}% as soon as it was unplugged`);
    this.shake = null; this.rec.startLevel = level; this.to('run', 'bluetooth', t);
  }

  run(t, level, cable, bus) {
    const { rec } = this;
    if (this.held('cable', cable, t, LIMITS.sure)) { this.problem('the cable was plugged in during the run'); this.finish(t); return; }
    const lowest = rec.steps.at(-1)?.level ?? rec.startLevel;
    if (cable || level >= lowest) { this.dropAt = null; return; }
    // The first moment below the last level counts, once it has stayed there.
    if (this.dropAt === null || this.dropAt === undefined || t - this.dropAt.last > LIMITS.gap) this.dropAt = { t, max: level };
    this.dropAt.last = t; this.dropAt.max = Math.max(this.dropAt.max, level);
    if (t - this.dropAt.t >= LIMITS.hold) { rec.steps.push({ t: this.dropAt.t, level: this.dropAt.max }); this.dropAt = null; }
  }

  empty(t, level, cable) {
    const { rec } = this;
    if (this.held('cable', cable, t, LIMITS.sure)) { this.to('recharge', 'rechargeStart', this.since.cable); return; }
    if (cable) return;
    // An empty battery recovers a little and may connect again for a moment. With a good level left it was only a lost connection.
    if (this.held('back', level > LIMITS.low, t, LIMITS.hold)) { rec.gaps.push({ from: rec.times.empty, to: t, phase: 'run' }); delete rec.times.empty; this.to('run', null, t); }
  }

  recharge(t, level, cable) {
    this.rec.chargeError = cable && level >= 14;
    if (this.held('full', cable && level === FULL, t, LIMITS.sure)) this.to('done', 'refilled', this.since.full);
  }

  // A send of the load succeeded.
  sent(t) {
    const { rec } = this; if (rec.phase !== 'run') return;
    if (rec.lastSent !== null && t - rec.lastSent > LIMITS.loadGap) this.problem('the load was not sent again for more than 10 s');
    rec.lastSent = t;
  }

  // A button was pressed, or the controller connected.
  touched(t) { this.rec.lastInput = t; }

  // The Bluetooth connection ended at t (when the computer noticed).
  lost(t) {
    const { rec } = this; if (rec.phase !== 'run') return;
    if (rec.level > LIMITS.low && rec.lastInput && Math.abs(rec.lastSeen - rec.lastInput - LIMITS.idle) < 20000) {
      this.problem(`not empty (about ${rec.level * 10}%): macOS switched the controller off after 15 minutes without a button press`); this.finish(rec.lastSeen); return;
    }
    if (t - rec.lastSeen > LIMITS.end) { rec.gaps.push({ from: rec.lastSeen, to: t, phase: 'run' }); }
    this.finish(rec.lastSeen, true);
  }

  // The computer slept between two moments. Right after the end, the sleep itself may have cut the connection.
  slept(from) { const { rec } = this; if (rec.phase === 'empty' && from - rec.times.empty < 2 * MINUTE) this.problem('the computer went to sleep just when the run ended'); }

  finish(t, empty = false) {
    const { rec } = this; this.row(t);
    const rows = rec.log.filter(r => r.phase === 'run' && r.shake !== null), still = rows.filter(r => r.shake < LIMITS.still).length;
    if (rec.lastSent === null || t - rec.lastSent > LIMITS.loadGap) this.problem('the load was not being sent at the end');
    if (rows.length && still > rows.length / 2) this.problem('the motion sensor felt no vibration, so the motors were not running');
    else if (still) this.note(`no vibration felt in ${still} of ${rows.length} minutes`);
    if (empty && rec.level > LIMITS.low) this.note(`the last level was still ${rec.level * 10}%, check that it really was empty`);
    if (empty) this.to('empty', 'empty', t); else this.to('stopped', 'stopped', t);
  }

  // The person ends it. A run that already was empty keeps its result.
  stop(t) {
    const { rec } = this; if (!active(rec)) return;
    if (rec.phase === 'run') { this.problem('stopped before the battery was empty'); this.finish(t); } else this.to(rec.times.empty ? 'done' : 'stopped', null, t);
  }
}

// ---------- results ----------
export const runtime = rec => rec.times.empty && rec.times.bluetooth ? rec.times.empty - rec.times.bluetooth : null;
export function problemsOf(rec) {
  const gaps = rec.gaps.filter(g => g.phase === 'run'), longest = Math.max(0, ...gaps.map(g => g.to - g.from));
  return [...(gaps.length ? [`${gaps.length} gap${gaps.length > 1 ? 's' : ''} over 5 s, longest ${span(longest)}`] : []), ...rec.problems];
}
export const valid = rec => runtime(rec) !== null && !problemsOf(rec).length;
const sameLoad = (a, b) => a.motors === b.motors && a.color === b.color;

// baselines: { V1: { id, label, ms, ah, load, at }, V2: ... }
export function compare(rec, baselines = {}, { ok, worn } = DEFAULTS) {
  const base = baselines[rec.model]; if (!valid(rec)) return { why: 'not compared' };
  if (!base) return { why: `no baseline for ${rec.model} yet` };
  if (!sameLoad(base.load, rec.load)) return { why: 'not compared, the baseline had another load', base };
  const percent = Math.round(runtime(rec) / base.ms * 100);
  return { percent, base, verdict: percent >= ok ? 'OK' : percent >= worn ? 'WORN' : 'REPLACE' };
}

export function baselineOf(rec) {
  if (runtime(rec) === null) throw new Error('This run has not reached the end, so it cannot be the baseline.');
  if (!valid(rec)) throw new Error(`This run is invalid (${problemsOf(rec).join('; ')}), so it cannot be the baseline.`);
  if (!['V1', 'V2'].includes(rec.model)) throw new Error('Unknown model.');
  return { id: rec.id, label: rec.label, ms: runtime(rec), ah: rec.ah, load: { ...rec.load }, at: rec.times.bluetooth };
}

export function checkSettings(s) {
  for (const k of ['ok', 'worn']) if (!Number.isFinite(s[k]) || s[k] <= 0 || s[k] > 100) throw new Error('The limits must be between 1 and 100 percent.');
  if (s.worn >= s.ok) throw new Error('The WORN limit must be below the OK limit.');
  return s;
}
export function checkAh(x) { const n = typeof x === 'string' ? Number(x.trim().replace(',', '.') || NaN) : x; if (!Number.isFinite(n) || n <= 0 || n > 10) throw new Error('Enter the capacity in Ah, for example 0.95. For mAh, divide by 1000.'); return n; }

export function span(ms) { const m = Math.round(ms / MINUTE); return ms < MINUTE ? `${Math.round(ms / 1000)} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; }
const clock = ms => { const m = Math.round(ms / MINUTE); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const two = n => String(n).padStart(2, '0');
const when = t => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };

export const MOMENTS = { chargeStart: 'charge start', full: 'full', bluetooth: 'Bluetooth connect', empty: 'empty', stopped: 'stopped', rechargeStart: 'recharge start', refilled: 'full again' };
const SPANS = [['charge', 'chargeStart', 'full'], ['full to start', 'full', 'bluetooth'], ['rundown', 'bluetooth', 'empty'], ['until plugged in', 'empty', 'rechargeStart'], ['recharge', 'rechargeStart', 'refilled']];
export function durations(rec) {
  const T = rec.times, all = Object.values(T), out = {};
  for (const [name, a, b] of SPANS) if (T[a] && T[b]) out[name] = T[b] - T[a];
  if (all.length > 1) out['end to end'] = Math.max(...all) - Math.min(...all);
  return out;
}

export function rundownText(rec, baselines, limits) {
  const ms = runtime(rec), T = rec.times, bad = problemsOf(rec), c = compare(rec, baselines, limits), L = [];
  L.push(`UNIT ${rec.label || 'unlabelled'} | rundown ${rec.id ?? '-'} | ${rec.model} ${rec.board}`);
  const steps = rec.steps.length ? `, steps at ${rec.steps.map(s => `${s.level * 10}% ${clock(s.t - T.bluetooth)}`).join(', ')}` : '', load = `load: motors ${rec.load.motors}, light bar on (${rec.load.color})`;
  L.push(ms !== null ? `BATTERY RUNDOWN: ${Math.floor(Math.round(ms / MINUTE) / 60)} h ${Math.round(ms / MINUTE) % 60} min to shutoff${steps}, ${load}`
    : T.bluetooth ? `BATTERY RUNDOWN: ${rec.phase === 'run' ? 'running' : 'stopped'} after ${span((T.stopped ?? rec.lastSeen) - T.bluetooth)}${steps}, ${load}` : `BATTERY RUNDOWN: not started, ${load}`);
  if (bad.length) L.push(`RESULT: INVALID | ${bad.join('; ')}`);
  if (ms !== null) L.push(c.percent !== undefined ? `vs baseline: ${c.percent}% | ${c.verdict} | baseline ${rec.model} ${span(c.base.ms)}${c.base.label ? ` (${c.base.label})` : ''}` : `vs baseline: ${c.why}`);
  if (rec.ah !== null) L.push(`CAPACITY: ${rec.ah} Ah charged${c.percent !== undefined && c.base.ah ? `, ${Math.round(rec.ah / c.base.ah * 100)}% of the baseline` : ''}`);
  const D = Object.entries(durations(rec)); if (D.length) L.push(`DURATIONS: ${D.map(([n, d]) => `${n} ${span(d)}`).join(', ')}`);
  const M = Object.entries(MOMENTS).filter(([k]) => T[k]); if (M.length) L.push(`TIMES: ${M.map(([k, n]) => `${n} ${when(T[k])}`).join(', ')}`);
  const other = rec.gaps.filter(g => g.phase !== 'run').length, notes = [...rec.notes, ...(other ? [`${other} gap${other > 1 ? 's' : ''} while charging, so those times may be late`] : []), ...(rec.hidden ? [`the tab was hidden ${rec.hidden === 1 ? 'once' : `${rec.hidden} times`}`] : [])];
  if (notes.length) L.push(`NOTE: ${notes.join('; ')}`);
  return clean(L.join('\n'));
}

// The log as text. The key of the unit stays out of it.
export function rundownExport(rec, format, baselines, limits) {
  const iso = t => new Date(t).toISOString();
  if (format === 'csv') {
    const rows = [...rec.log.map(r => [r.t, 'level', r.phase, r.level, r.cable ? 1 : 0, r.shake ?? '']),
      ...rec.steps.map(s => [s.t, 'step', 'run', s.level, 0, '']), ...rec.gaps.flatMap(g => [[g.from, 'gap start', g.phase, '', '', ''], [g.to, 'gap end', g.phase, '', '', '']]),
      ...Object.entries(rec.times).map(([k, t]) => [t, MOMENTS[k], '', '', '', ''])].sort((a, b) => a[0] - b[0]), t0 = rows[0]?.[0] ?? 0;
    return ['time,minutes,event,phase,level,cable,shake_g', ...rows.map(([t, ...r]) => [iso(t), ((t - t0) / MINUTE).toFixed(2), ...r].join(','))].join('\n');
  }
  if (format !== 'json') throw new Error('Format must be csv or json');
  const c = compare(rec, baselines, limits), { id, label, model, board, family, load, phase, log, steps, gaps, notes, ah } = rec, stamp = (o, ...k) => ({ ...o, ...Object.fromEntries(k.map(x => [x, iso(o[x])])) });
  return JSON.stringify({ rundown: id, label, family, model, board, load, phase, valid: valid(rec), minutes: runtime(rec) === null ? null : Math.round(runtime(rec) / 6000) / 10, percentOfBaseline: c.percent ?? null, verdict: c.verdict ?? null, ah,
    problems: problemsOf(rec), notes, times: Object.fromEntries(Object.entries(rec.times).map(([k, t]) => [k, iso(t)])), minutesPerPhase: Object.fromEntries(Object.entries(durations(rec)).map(([k, d]) => [k, Math.round(d / 6000) / 10])),
    steps: steps.map(s => stamp(s, 't')), gaps: gaps.map(g => stamp(g, 'from', 'to')), log: log.map(r => stamp(r, 't')) }, (k, v) => typeof v === 'string' ? clean(v) : v);
}

// What the person has to do now. here: this controller is connected.
// idle: ms since the last button press, when the computer switches idle controllers off.
export function prompt(rec, here, idle = 0) {
  const T = rec.times, level = rec.level > 10 ? 'full' : `about ${rec.level * 10}%`;
  if (rec.phase === 'charge') return rec.chargeError ? 'Charging error: the battery is too hot or too cold, or the cable or battery is bad' : here ? rec.cable ? `Charging, ${level}. Leave it plugged in` : 'Not full yet. Plug the cable in again' : 'Plug the cable in, click Connect controller and pick it';
  if (rec.phase === 'full') return 'Full: unplug and press PS';
  if (rec.phase === 'run' && here && idle >= LIMITS.idleWarn) return `Press any button on the controller now, or hold L2 half down with a rubber band. The Mac switches it off in ${span(Math.max(0, LIMITS.idle - idle))}`;
  if (rec.phase === 'run') return here ? `Running for ${span(rec.lastSeen - T.bluetooth)}, battery ${level}. Leave it alone` : 'Connection lost. Waiting for the controller';
  const ah = rec.ah === null ? ' Reset the Ah counter of the FNB58 first, and enter the Ah here when it is full' : '';
  if (rec.phase === 'empty' && rec.level > LIMITS.low) return `Switched off at ${level} after ${span(runtime(rec))}, so it may not be empty. Press PS once. If it stays off, charge it through the FNB58.${ah}`;
  if (rec.phase === 'empty') return `Empty after ${span(runtime(rec))}. Plug in through the FNB58, then press PS (or click Connect controller, if it is plugged into this computer).${ah}`;
  if (rec.phase === 'recharge') return rec.chargeError ? 'Charging error: the battery is too hot or too cold, or the cable or battery is bad' : `Recharging, ${level}.${rec.ah === null ? ' Enter the Ah of the FNB58 when it is full' : ''}`;
  if (rec.phase === 'done') return rec.ah === null && T.refilled ? 'Full again: enter the Ah of the FNB58' : 'Finished';
  return rec.problems.length ? `Stopped: ${rec.problems.join('; ')}` : 'Stopped';
}

// How strongly the controller shakes: the spread of the accelerometer over 250 readings, in g. That is 1 s over USB and about 3 s over Bluetooth.
export class Shake {
  constructor() { this.clear(); }
  clear() { this.n = 0; this.sum = [0, 0, 0]; this.square = [0, 0, 0]; }
  push(m) {
    for (let i = 0; i < 3; i++) { const x = m[3 + i] / 8192; this.sum[i] += x; this.square[i] += x * x; }
    if (++this.n < 250) return null;
    const v = [0, 1, 2].reduce((a, i) => a + Math.max(0, this.square[i] / this.n - (this.sum[i] / this.n) ** 2), 0); this.clear();
    return Math.round(Math.sqrt(v) * 1e4) / 1e4;
  }
}
