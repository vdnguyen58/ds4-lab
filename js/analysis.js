// Stick, button, trigger and touchpad analysis. Pure, no DOM.
//
// This is a port of ds4-tester-v2.js (kept in test/reference). The thresholds were calibrated on real controllers:
// do not change them without new bench data. test/parity.test.js checks every number against the original.
//
// The checks work on segments [from, to) of a recording. With step markers each check gets only its own step (rest gets
// all the time the stick was not being tested); without them it gets the whole session and relies on the v2 heuristics.
//
// Changed from v2 after the first real unit (#4): rest needs 10 s instead of 3, uses the median range below 20 slices,
// and also judges where the stick rests.

import { STEPS } from './steps.js';

const HZ = 250; // the DS4 report rate over USB; v2 counts time in samples at this rate

export const nv = c => (c - 128) / 127;
const med = a => { const s = Array.from(a).sort((p, q) => p - q); return s[s.length >> 1]; };
const DIRS = ['R', 'UR', 'U', 'UL', 'L', 'DL', 'D', 'DR'];
export const dirOf = (x, y) => DIRS[((Math.round(Math.atan2(-y, x) * 4 / Math.PI) % 8) + 8) % 8];

// The part of the recording after the last gap of more than 1 s.
export function lastSession(rec, gapMs = 1000) {
  let start = 0;
  for (let k = 1; k < rec.n; k++) if (rec.t[k] - rec.t[k - 1] > gapMs) start = k;
  return [start, rec.n];
}

// step code -> segment of its last attempt, preferring attempts that were not skipped.
export function pickSteps(rec, [from, to]) {
  const skipped = new Set(rec.skipped || []), runs = new Map();
  for (let k = from; k < to;) {
    const m = rec.step[k], a = k;
    while (k < to && rec.step[k] === m) k++;
    if (!m) continue;
    const code = m & 0xff, bad = skipped.has(m), prev = runs.get(code);
    if (!prev || prev.bad || !bad) runs.set(code, { seg: [a, k], bad });
  }
  return new Map([...runs].map(([code, r]) => [code, r.seg]));
}

// Where one stick was not being tested: everything outside its own steps, without the first second of step A (the
// controller has just been put down) and without step A attempts that were disturbed or skipped.
export function quietSegments(rec, [from, to], side) {
  const own = new Set(STEPS.filter(s => s.side === side).map(s => s.code)), skipped = new Set(rec.skipped || []), out = [];
  for (let k = from; k < to;) {
    const m = rec.step[k], code = m & 0xff; let a = k;
    while (k < to && rec.step[k] === m) k++;
    if (own.has(code) || (code === 1 && skipped.has(m))) continue;
    if (code === 1) { const t0 = rec.t[a]; while (a < k && rec.t[a] < t0 + 1000) a++; }
    if (out.length && out.at(-1)[1] === a) out.at(-1)[1] = k; else if (a < k) out.push([a, k]);
  }
  return out;
}

function stickData(rec, [from, to], off) {
  const n = to - from, X = new Uint8Array(n), Y = new Uint8Array(n), R = new Float64Array(n), T = rec.t.subarray(from, to);
  for (let k = 0; k < n; k++) {
    X[k] = rec.v[(from + k) * 4 + off]; Y[k] = rec.v[(from + k) * 4 + off + 1];
    R[k] = Math.hypot(nv(X[k]), nv(Y[k]));
  }
  return { X, Y, R, T, n };
}

const range = (V, a, b) => { let lo = 255, hi = 0; for (let k = a; k < b; k++) { if (V[k] < lo) lo = V[k]; if (V[k] > hi) hi = V[k]; } return hi - lo; };

// Rest jitter: windows near centre (r < 0.25), trimmed 300 ms at both ends, excluding 500 ms around this stick's own
// L3/R3 clicks (the thumb moves the stick while clicking). Jitter is out-and-back spikes (4+ counts away and straight
// back) per second, and the 90th-percentile range in 0.5 s slices (the median below 20 slices, where the 90th percentile
// would be the worst slice and one bump would fail a stick). A thumb moves the stick smoothly; a bouncing wiper
// flips back and forth.
export function restCheck(rec, segs, off, clickMask) {
  let samples = 0, spikes = 0, sx = 0, sy = 0; const slices = [];
  for (const seg of segs) {
    const { X, Y, R, n } = stickData(rec, seg, off), near = new Uint8Array(n);
    for (let k = 0, filled = 0; k < n; k++) if (rec.b[(seg[0] + k) * 5 + 1] & clickMask) {
      const end = Math.min(n, k + 125);
      for (let q = Math.max(filled, k - 125, 0); q < end; q++) near[q] = 1;
      filled = end;
    }
    let k = 0;
    while (k < n) {
      while (k < n && R[k] >= 0.25) k++;
      const a = k; while (k < n && R[k] < 0.25) k++;
      const s = a + 75, e = k - 75;
      if (e - s < 250) continue;
      for (let q = s + 1; q < e - 1; q++) {
        if (near[q]) continue; samples++; sx += X[q]; sy += Y[q];
        for (const V of [X, Y]) { const d1 = V[q] - V[q - 1], d2 = V[q + 1] - V[q]; if (Math.abs(d1) >= 4 && Math.abs(d2) >= 4 && Math.sign(d1) !== Math.sign(d2) && Math.abs(V[q + 1] - V[q - 1]) <= 2) spikes++; }
      }
      for (let q = s; q + 125 <= e; q += 125) {
        let skip = false; for (let z = q; z < q + 125; z++) if (near[z]) { skip = true; break; } if (skip) continue;
        slices.push(Math.max(range(X, q, q + 125), range(Y, q, q + 125)));
      }
    }
  }
  slices.sort((p, q) => p - q);
  const n = slices.length, median = n < 20, sec = samples / HZ, rate = samples ? spikes / sec : 0;
  const spread = n ? slices[Math.floor(n * (median ? 0.5 : 0.9))] : 0, at = samples ? [nv(sx / samples), nv(sy / samples)] : null;
  const jitter = (rate > 2 || spread > 5) ? 'FAIL' : (rate > 0.3 || spread > 3) ? 'BORDERLINE' : 'OK';
  return { v: sec < 10 ? 'INSUFFICIENT' : jitter, jitter, sec, rate, range: spread, slices: n, median, at };
}

// Where the stick rests, on the same scale as the landings (worst axis). Resting off centre in the same place as it
// lands (within 0.03, the v2 limit for "the same spot") is centre calibration, not wear.
export function restPosition(rest, landing) {
  const off = rest.at ? Math.max(Math.abs(rest.at[0]), Math.abs(rest.at[1])) : 0;
  const same = !!(rest.at && landing.mean) && Math.hypot(rest.at[0] - landing.mean[0], rest.at[1] - landing.mean[1]) <= 0.03;
  rest.position = off <= 0.05 ? 'OK' : same ? 'CALIBRATE' : off <= 0.10 ? 'BORDERLINE' : 'FAIL';
  if (rest.v !== 'INSUFFICIENT' && RANK[rest.position] > RANK[rest.v]) rest.v = rest.position;
  return rest;
}

// Landings after release: median from 150 ms after dropping below 0.2, steady within 3 counts for 200 ms or more.
export function landingCheck(rec, segs, off) {
  const land = []; let pushes = 0;
  for (const seg of segs) {
    const { X, Y, R, T, n } = stickData(rec, seg, off); let k = 0;
    while (k < n) {
      while (k < n && R[k] <= 0.5) k++; if (k >= n) break;
      let pk = k; pushes++;
      while (k < n && R[k] > 0.2) { if (R[k] > R[pk]) pk = k; k++; }
      if (k >= n) break;
      const tr = T[k]; let a = k; while (a < n && T[a] < tr + 150) a++;
      let e = a; while (e < n && R[e] <= 0.2) e++;
      let a2 = a; while (a2 < e && T[a2] < tr + 250) a2++;
      const mx = med(X.subarray(a, Math.max(a2, a + 1))), my = med(Y.subarray(a, Math.max(a2, a + 1)));
      let b = a; while (b < e && Math.abs(X[b] - mx) <= 3 && Math.abs(Y[b] - my) <= 3) b++;
      if (b > a && T[b - 1] - T[a] >= 200) land.push({ from: dirOf(nv(X[pk]), nv(Y[pk])), x: nv(med(X.subarray(a, b))), y: nv(med(Y.subarray(a, b))) });
      k = e;
    }
  }
  const r = { v: 'INSUFFICIENT', pushes, land };
  if (land.length < 6 || new Set(land.map(q => q.from)).size < 4) return r;
  r.worst = Math.max(...land.map(q => Math.max(Math.abs(q.x), Math.abs(q.y))));
  const mx = land.reduce((s, q) => s + q.x, 0) / land.length, my = land.reduce((s, q) => s + q.y, 0) / land.length;
  r.mean = [mx, my];
  r.spread = Math.max(...land.map(q => Math.hypot(q.x - mx, q.y - my)));
  // The same spot from every direction, away from centre: centre calibration, not a worn stick.
  r.offset = Math.hypot(mx, my) > 0.04 && r.spread <= 0.03;
  r.v = r.worst <= 0.05 ? 'OK' : r.offset ? 'CALIBRATE' : r.worst <= 0.10 ? 'BORDERLINE' : 'FAIL';
  return r;
}

// Edge twitch: out-and-back spikes while pushed out (r > 0.6): one sample jumps 6+ counts and comes back within 3.
export function twitchCheck(rec, segs, off) {
  let pushed = 0, spikes = 0; const dirs = {};
  for (const seg of segs) {
    const { X, Y, R, n } = stickData(rec, seg, off);
    for (let k = 1; k < n - 1; k++) {
      if (R[k] < 0.6) continue; pushed++;
      for (const V of [X, Y]) {
        const d1 = V[k] - V[k - 1], d2 = V[k + 1] - V[k];
        if (Math.abs(d1) >= 6 && Math.abs(d2) >= 6 && Math.sign(d1) !== Math.sign(d2) && Math.abs(V[k + 1] - V[k - 1]) <= 3) {
          spikes++; const dd = dirOf(nv(X[k]), nv(Y[k])); dirs[dd] = (dirs[dd] || 0) + 1;
        }
      }
    }
  }
  const sec = pushed / HZ, rate = pushed ? spikes / sec : 0;
  return { v: sec < 10 ? 'INSUFFICIENT' : rate <= 0.5 ? 'OK' : rate <= 3 ? 'BORDERLINE' : 'FAIL', sec, spikes, rate, dirs };
}

// Reach: max radius per 10-degree sector (r > 0.7), judged against 1.0 and not against the average, because many
// replacement sticks have a squarer output (diagonals reach 1.3-1.4) and are healthy.
export function circleCheck(rec, segs, off) {
  const sec = new Array(36).fill(0);
  for (const seg of segs) {
    const { X, Y, R, n } = stickData(rec, seg, off);
    for (let k = 0; k < n; k++) { if (R[k] < 0.7) continue; const a = ((Math.atan2(-nv(Y[k]), nv(X[k])) * 180 / Math.PI) + 360) % 360; const s = Math.floor(a / 10) % 36; sec[s] = Math.max(sec[s], R[k]); }
  }
  const got = sec.filter(v => v > 0), r = { v: 'INSUFFICIENT', sectors: got.length, reach: sec };
  if (got.length < 32) return r;
  const avg = a => a.reduce((p, q) => p + q, 0) / a.length;
  const card = [0, 9, 18, 27].map(i => sec[i]).filter(v => v > 0), diag = [4, 13, 22, 31].map(i => Math.max(sec[i], sec[i + 1])).filter(v => v > 0);
  r.min = Math.min(...got); r.max = Math.max(...got);
  r.shape = card.length && diag.length ? avg(diag) / avg(card) : 0;
  r.square = r.shape > 1.15;
  r.short = sec.map((v, i) => ({ deg: i * 10, r: v })).filter(q => q.r > 0 && q.r < 0.95);
  r.v = sec.some(v => v > 0 && v < 0.90) ? 'FAIL' : r.short.length ? 'BORDERLINE' : 'OK';
  return r;
}

export function clickCheck(rec, segs, mask) {
  const holds = []; let chatter = 0;
  for (const [from, to] of segs) {
    let down = null, lastUp = -1e9, prev = null;
    for (let j = from; j < to; j++) {
      const on = !!(rec.b[j * 5 + 1] & mask), t = rec.t[j];
      if (prev !== null && on !== prev) {
        if (on) { if (t - lastUp < 40) chatter++; down = t; }
        else if (down !== null) { const du = t - down; if (du < 25) chatter++; holds.push(du); down = null; lastUp = t; }
      }
      prev = on;
    }
  }
  const real = holds.filter(p => p >= 25).length;
  return { v: real < 5 ? 'INSUFFICIENT' : chatter === 0 ? 'OK' : chatter <= 1 ? 'BORDERLINE' : 'FAIL', real, chatter, holds };
}

const BTN = [['Square', 0, 0x10], ['Cross', 0, 0x20], ['Circle', 0, 0x40], ['Triangle', 0, 0x80], ['L1', 1, 0x01], ['R1', 1, 0x02], ['L2', 1, 0x04], ['R2', 1, 0x08], ['Share', 1, 0x10], ['Options', 1, 0x20], ['L3', 1, 0x40], ['R3', 1, 0x80], ['PS', 2, 0x01], ['Touchpad', 2, 0x02]];
const HAT = { Up: [7, 0, 1], Right: [1, 2, 3], Down: [3, 4, 5], Left: [5, 6, 7] };
export const BUTTONS = [...BTN.map(b => b[0]), ...Object.keys(HAT)];

// Names of the pressed buttons, from the three button bytes starting at b[o].
export function pressed(b, o = 0) {
  const out = [];
  for (const [name, byte, mask] of BTN) if (b[o + byte] & mask) out.push(name);
  const hat = b[o] & 0x0f;
  for (const name in HAT) if (HAT[name].includes(hat)) out.push(name);
  return out;
}

export function buttonCheck(rec, [from, to]) {
  const count = {}; let prev = null, key = -1, now = [];
  for (let j = from; j < to; j++) {
    const k = rec.b[j * 5] | (rec.b[j * 5 + 1] << 8) | ((rec.b[j * 5 + 2] & 3) << 16);
    if (k === key) continue;
    key = k; now = pressed(rec.b, j * 5);
    if (prev) for (const name of now) if (!prev.includes(name)) count[name] = (count[name] || 0) + 1;
    prev = now;
  }
  const missing = BUTTONS.filter(name => !count[name]);
  return { v: missing.length ? 'NOT SEEN' : 'OK', count, missing };
}

// Return to zero is judged on long windows after a release, because a finger resting on the trigger reads 1-20:
// the trigger must read exactly 0 for 98% or more of a window of 2 s or more, at least once.
// seg holds the presses: the whole session, because one full press anywhere shows that the trigger reaches the end.
// offSeg is the "fingers off" step; without it the windows come from seg too, as in v2.
export function triggerCheck(rec, seg, o, offSeg = null) {
  const peaks = []; let max = 0, clean = 0, stuck = 0, longest = 0, cur = 0;
  const at = j => rec.b[j * 5 + o], [from, to] = seg;
  const judge = (a, b) => {
    if (b - a < 500) return;
    let zero = 0, min = 255; for (let j = a; j < b; j++) { const x = at(j); if (x === 0) zero++; if (x < min) min = x; }
    if (zero / (b - a) >= 0.98) clean++; if (min > 5) stuck++;
  };
  for (let j = from; j < to; j++) { const x = at(j); if (x > max) max = x; if (x === 0) { cur++; if (cur > longest) longest = cur; } else cur = 0; }
  for (let k = from; k < to;) {
    while (k < to && at(k) < 200) k++; if (k >= to) break;
    let peak = 0; while (k < to && at(k) > 20) peak = Math.max(peak, at(k++));
    peaks.push(peak);
    const a = k; while (k < to && at(k) <= 20) k++;
    if (!offSeg) judge(a + 75, k);
  }
  if (offSeg) judge(offSeg[0] + 75, offSeg[1]);
  const presses = peaks.length;
  return { v: presses < 2 ? 'INSUFFICIENT' : max < 250 ? 'FAIL' : clean > 0 ? 'OK' : stuck > 0 ? 'FAIL' : 'CHECK', max, presses, peaks, clean, stuck, zeroSec: longest / HZ };
}

export const TOUCH_EDGES = { left: 100, right: 1800, top: 100, bottom: 840 }; // v2 limits, of 0-1919 and 0-942
export function touchCheck(rec, [from, to]) {
  let touches = 0, two = 0, down = false, xmin = 1e9, xmax = -1, ymin = 1e9, ymax = -1;
  for (let j = from; j < to; j++) {
    const fl = rec.tp[j * 3], x = rec.tp[j * 3 + 1], y = rec.tp[j * 3 + 2];
    if (fl & 1) { if (!down) { touches++; down = true; } xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); ymin = Math.min(ymin, y); ymax = Math.max(ymax, y); } else down = false;
    if ((fl & 3) === 3) two++;
  }
  const E = TOUCH_EDGES;
  return { v: touches === 0 ? 'INSUFFICIENT' : (xmin > E.left || xmax < E.right || ymin > E.top || ymax < E.bottom) ? 'CHECK EDGES' : two === 0 ? 'CHECK 2-FINGER' : 'OK',
    touches, two, x: touches ? [xmin, xmax] : null, y: touches ? [ymin, ymax] : null };
}

const RANK = { FAIL: 4, CALIBRATE: 3, BORDERLINE: 2, INSUFFICIENT: 1, OK: 0 };
const VERDICT = { FAIL: 'REPLACE', CALIBRATE: 'CALIBRATE THEN RETEST', BORDERLINE: 'BORDERLINE', INSUFFICIENT: 'INCOMPLETE', OK: 'PASS' };

export function analyze(rec) {
  const all = lastSession(rec), n = all[1] - all[0];
  if (n < 500) return { error: `Not enough data (${n} samples). Connect the controller and collect some more.`, samples: n };
  const sec = (rec.t[all[1] - 1] - rec.t[all[0]]) / 1000;
  const steps = pickSteps(rec, all), code = id => STEPS.find(s => s.id === id).code;
  // Segments of the given steps, or the whole session when none of them was recorded.
  const use = (...ids) => { const s = ids.map(id => steps.get(code(id))).filter(Boolean); return s.length ? s : [all]; };
  const redo = new Set();

  const stick = (side, off, mask) => {
    const edge = use(`C-${side}`, `D-${side}`);
    const checks = {
      rest: restCheck(rec, quietSegments(rec, all, side), off, mask), landing: landingCheck(rec, use(`B-${side}`), off),
      twitch: twitchCheck(rec, edge, off), circle: circleCheck(rec, edge, off), click: clickCheck(rec, use(`E-${side}`), mask),
    };
    restPosition(checks.rest, checks.landing);
    const from = { rest: 'A', landing: `B-${side}`, twitch: `D-${side}`, circle: `C-${side}`, click: `E-${side}` };
    for (const c in checks) if (checks[c].v === 'INSUFFICIENT') redo.add(from[c]);
    const worst = Object.values(checks).reduce((a, c) => RANK[c.v] > RANK[a] ? c.v : a, 'OK');
    return { verdict: VERDICT[worst], checks };
  };
  const left = stick('left', 0, 0x40), right = stick('right', 2, 0x80);
  const buttons = buttonCheck(rec, all), off = steps.get(code('F-release'));
  const l2 = triggerCheck(rec, all, 3, off), r2 = triggerCheck(rec, all, 4, off), touch = touchCheck(rec, use('G')[0]);
  if (buttons.missing.length) redo.add('F-buttons');
  for (const t of [l2, r2]) { if (t.v === 'INSUFFICIENT') redo.add('F-triggers'); if (t.v === 'CHECK') redo.add('F-release'); }
  if (touch.v !== 'OK') redo.add('G');
  return { samples: n, sec, hz: n / sec, markers: steps.size, left, right, buttons, l2, r2, touch,
    redo: STEPS.filter(s => redo.has(s.id)).map(s => s.id) };
}
