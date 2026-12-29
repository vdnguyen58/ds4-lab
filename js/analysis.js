// Stick, button, trigger and touchpad analysis. Pure, no DOM.
//
// This is a port of ds4-tester-v2.js (kept in test/reference). The thresholds were calibrated on real controllers:
// do not change them without new bench data. test/parity.test.js checks every number against the original.
//
// The checks work on segments [from, to) of a recording. With step markers each check gets only its own step; without
// them it gets the whole session and relies on the v2 heuristics. The two rest checks are not from v2: they use every
// quiet window of the session, because a worn stick comes to rest in a different place after each use.

import { STEPS, OLD_STEPS, markerStep } from './steps.js';

const HZ = 250; // the DS4 report rate over USB, taken for the DS5 too; v2 counts time in samples at this rate

// Limits of the rest checks. First estimates from 3 real units (#4 twice, #10): tune them when healthy units come in.
// Positions are normalised: 0 is centre, 1.0 is full deflection, one count is 0.008.
export const QUIET = { radius: 0.25, minSec: 2, settleSec: 1, moveCounts: 8 };
export const REST_POSITION = {
  worstOk: 0.05, worstFail: 0.10,       // furthest window from centre, worst axis
  spreadOk: 0.04, spreadFail: 0.08,     // how far apart the windows are, worst axis. Between #4 left (0.071, judged not
                                        // a fail) and the least bad worn stick, #4 right (0.094)
  spreadCalibrate: 0.03,                // off centre, but always in the same place: the stored centre is wrong, not the stick
  worstCalibrate: 0.30,                 // further off than this is not a stored centre: the module may not be seated
  steadyCounts: 3,                      // a stick that holds this still during hands off has a rest spot
  agree: 0.03,                          // average rest and average landing count as the same place
  minWindows: 3, minSec: 20,
};
// Rates are out-and-back spikes of 3+ counts per second. Healthy sticks have 0 to 0.1, worn ones 1.6 or more (#16, #17).
export const REST_JITTER = { rateOk: 0.3, rateFail: 1, rangeOk: 3, rangeFail: 5, p90Slices: 20, minSec: 10 };

export const nv = c => (c - 128) / 127;
export const median = a => med(a);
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

// Splits a quiet stretch [a, b) where the stick moves more than 8 counts within a second (a thumb brushing it) and
// drops the moving parts. It looks at medians of 0.4 s, so the spikes of a bad wiper do not count as movement.
function stillParts(rec, a, b, off) {
  const size = 25, n = Math.floor((b - a) / size), out = []; if (n < 1) return out;
  const moving = new Uint8Array(n);
  for (const c of [off, off + 1]) {
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const lo = Math.max(a, a + i * size - 38), v = []; for (let j = lo; j < Math.min(b, lo + 101); j++) v.push(rec.v[j * 4 + c]); m[i] = med(v); }
    for (let i = 0; i < n; i++) if (range(m, Math.max(0, i - 5), Math.min(n, i + 6)) > QUIET.moveCounts) moving[i] = 1;
  }
  for (let i = 0; i < n;) {
    while (i < n && moving[i]) i++;
    const s = i; while (i < n && !moving[i]) i++;
    if (i > s) out.push([a + s * size, i === n ? b : a + i * size]);
  }
  return out;
}

// Where a stick was left alone: 2 s or more near centre, outside this stick's own steps, without the first second.
// home: the rest spot of a stick that sits too far off centre to be near it; quiet there counts too.
export function quietWindows(rec, [from, to], side, off, home = [0, 0]) {
  const own = new Set(STEPS.filter(s => s.side === side || s.rest === false).map(s => s.code)), out = [];
  const quiet = j => { const x = nv(rec.v[j * 4 + off]), y = nv(rec.v[j * 4 + off + 1]); return !own.has(rec.step[j] & 0xff) && (Math.hypot(x, y) < QUIET.radius || Math.hypot(x - home[0], y - home[1]) < QUIET.radius); };
  for (let k = from; k < to;) {
    while (k < to && !quiet(k)) k++;
    const a = k; while (k < to && quiet(k)) k++;
    for (const [p, q] of stillParts(rec, a, k, off)) {
      if (q - p < QUIET.minSec * HZ) continue;
      const s = p + QUIET.settleSec * HZ, axis = c => { const v = []; for (let j = s; j < q; j++) v.push(rec.v[j * 4 + c]); return nv(med(v)); };
      out.push({ from: s, to: q, x: axis(off), y: axis(off + 1), sec: (q - s) / HZ, step: markerStep(rec.step.subarray(p, q).find(m => m))?.id ?? null });
    }
  }
  return out;
}

// Rest position: a healthy stick comes back to the same place, near centre, every time it is left alone. Always the same
// place but off centre is a wrong stored centre (a new module, for example), however far off, up to worstCalibrate.
export function positionCheck(windows) {
  const L = REST_POSITION, sec = windows.reduce((a, w) => a + w.sec, 0), r = { v: 'INSUFFICIENT', sec, windows };
  if (windows.length < L.minWindows || sec < L.minSec) return r;
  const apart = axis => { const v = windows.map(w => w[axis]); return Math.max(...v) - Math.min(...v); };
  const [x, y] = [apart('x'), apart('y')], avg = axis => windows.reduce((a, w) => a + w[axis] * w.sec, 0) / sec;
  r.worst = Math.max(...windows.map(w => Math.max(Math.abs(w.x), Math.abs(w.y))));
  r.spread = Math.max(x, y); r.axis = x >= y ? 'X' : 'Y'; r.mean = [avg('x'), avg('y')];
  r.worn = r.spread > L.spreadFail;
  const same = r.spread <= L.spreadCalibrate;
  r.unseated = same && r.worst > L.worstCalibrate;
  r.v = r.worn || r.unseated || (r.worst > L.worstFail && !same) ? 'FAIL'
    : r.worst <= L.worstOk ? (r.spread <= L.spreadOk ? 'OK' : 'BORDERLINE')
    : same ? 'CALIBRATE' : 'BORDERLINE';
  return r;
}

// Where a stick is during "hands off", from its raw x and y values. off: too far from centre to count as quiet at all.
// steady: it holds still there. canFlick: it has a rest spot that the flicks can be measured from.
export function restSpot(X, Y) {
  const L = REST_POSITION, x = nv(med(X)), y = nv(med(Y)), radius = med(Array.from(X, (v, i) => Math.hypot(nv(v), nv(Y[i]))));
  const steady = Math.max(range(X, 0, X.length), range(Y, 0, Y.length)) <= L.steadyCounts, off = radius >= QUIET.radius, worst = Math.max(Math.abs(x), Math.abs(y));
  return { x, y, radius, worst, steady, off, canFlick: !off || (steady && worst <= L.worstCalibrate) };
}

// The rest spot of step A when it is too far off centre to be quiet, else null.
export function driftCheck(rec, seg, off) {
  if (!seg || seg[1] - seg[0] < 4 * HZ) return null;
  const { X, Y } = stickData(rec, seg, off), spot = restSpot(X, Y);
  return spot.off ? spot : null;
}

// R: distance from absolute centre, or from the stick's own rest centre if that is nearer.
function stickData(rec, [from, to], off, centre = [0, 0]) {
  const n = to - from, X = new Uint8Array(n), Y = new Uint8Array(n), R = new Float64Array(n), T = rec.t.subarray(from, to);
  for (let k = 0; k < n; k++) {
    X[k] = rec.v[(from + k) * 4 + off]; Y[k] = rec.v[(from + k) * 4 + off + 1];
    const x = nv(X[k]), y = nv(Y[k]); R[k] = Math.min(Math.hypot(x, y), Math.hypot(x - centre[0], y - centre[1]));
  }
  return { X, Y, R, T, n };
}

const range = (V, a, b) => { let lo = 255, hi = 0; for (let k = a; k < b; k++) { if (V[k] < lo) lo = V[k]; if (V[k] > hi) hi = V[k]; } return hi - lo; };

// Rest jitter, in the given windows without 500 ms around this stick's own L3/R3 clicks (the thumb moves the stick while
// clicking): out-and-back spikes (3+ counts away and straight back) per second, and the range in 0.5 s slices. A thumb
// moves the stick smoothly; a bouncing wiper flips back and forth. With few slices the 90th percentile is the worst
// slice and one bump would fail a stick, so then it is the median. big: only the spikes of 4+ counts, which is what v2 counted.
export function jitterCheck(rec, segs, off, clickMask) {
  const L = REST_JITTER, slices = []; let samples = 0, spikes = 0, bigSpikes = 0;
  for (const [from, to] of segs) {
    const near = new Uint8Array(to - from);
    for (let j = Math.max(0, from - 125), filled = 0; j < Math.min(rec.n, to + 125); j++) if (rec.b[j * 5 + 1] & clickMask) {
      const end = Math.min(to, j + 125) - from;
      for (let q = Math.max(filled, j - 125 - from, 0); q < end; q++) near[q] = 1;
      filled = Math.max(filled, end);
    }
    const { X, Y, n } = stickData(rec, [from, to], off);
    for (let q = 1; q < n - 1; q++) {
      if (near[q]) continue; samples++;
      for (const V of [X, Y]) { const d1 = V[q] - V[q - 1], d2 = V[q + 1] - V[q]; const size = Math.min(Math.abs(d1), Math.abs(d2)); if (size >= 3 && Math.sign(d1) !== Math.sign(d2) && Math.abs(V[q + 1] - V[q - 1]) <= 2) { spikes++; if (size >= 4) bigSpikes++; } }
    }
    for (let q = 0; q + 125 <= n; q += 125) if (!near.subarray(q, q + 125).includes(1)) slices.push(Math.max(range(X, q, q + 125), range(Y, q, q + 125)));
  }
  slices.sort((p, q) => p - q);
  const n = slices.length, median = n < L.p90Slices, sec = samples / HZ, rate = samples ? spikes / sec : 0, big = samples ? bigSpikes / sec : 0;
  const spread = n ? slices[Math.floor(n * (median ? 0.5 : 0.9))] : 0;
  return { v: sec < L.minSec ? 'INSUFFICIENT' : (rate > L.rateFail || spread > L.rangeFail) ? 'FAIL' : (rate > L.rateOk || spread > L.rangeOk) ? 'BORDERLINE' : 'OK', sec, rate, big, range: spread, slices: n, median };
}

// Landings after release: median from 150 ms after dropping below 0.2, steady within 3 counts for 200 ms or more.
// Push and release are measured from the stick's own rest centre: one that rests 0.2 off would never look released.
// Absolute centre counts too, so a stick that rests in one place and lands in another is still measured.
// The landing positions themselves are from absolute centre, so worst and mean show the offset.
export function landingCheck(rec, segs, off, centre = [0, 0]) {
  const land = []; let pushes = 0;
  for (const seg of segs) {
    const { X, Y, R, T, n } = stickData(rec, seg, off, centre); let k = 0;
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
const BTN5 = [...BTN.map(([name, ...at]) => [name === 'Share' ? 'Create' : name, ...at]), ['Mute', 2, 0x04]];
const btn = family => family === 'ds5' ? BTN5 : BTN;
export const buttonsOf = family => [...btn(family).map(b => b[0]), ...Object.keys(HAT)];

// Names of the pressed buttons, from the three button bytes starting at b[o].
export function pressed(b, o = 0, family = 'ds4') {
  const out = [];
  for (const [name, byte, mask] of btn(family)) if (b[o + byte] & mask) out.push(name);
  const hat = b[o] & 0x0f;
  for (const name in HAT) if (HAT[name].includes(hat)) out.push(name);
  return out;
}

export function buttonCheck(rec, [from, to]) {
  const count = {}, all = buttonsOf(rec.family), bits = rec.family === 'ds5' ? 7 : 3; let prev = null, key = -1, now = []; // DS4: the other bits are a counter
  for (let j = from; j < to; j++) {
    const k = rec.b[j * 5] | (rec.b[j * 5 + 1] << 8) | ((rec.b[j * 5 + 2] & bits) << 16);
    if (k === key) continue;
    key = k; now = pressed(rec.b, j * 5, rec.family);
    if (prev) for (const name of now) if (!prev.includes(name)) count[name] = (count[name] || 0) + 1;
    prev = now;
  }
  const missing = all.filter(name => !count[name]);
  return { v: missing.length ? 'NOT SEEN' : 'OK', count, missing, total: all.length };
}

// Return to zero is judged on long windows after a release, because a finger resting on the trigger reads 1-20:
// the trigger must read exactly 0 for 98% or more of a window of 2 s or more, at least once.
// seg holds the presses: the whole session, because one full press anywhere shows that the trigger reaches the end.
// offSeg is the "fingers off" step; without it the windows come from seg too, as in v2.
export function triggerCheck(rec, seg, o, offSeg = null) {
  const peaks = []; let max = 0, clean = 0, stuck = 0, back = 0, cur = 0;
  const at = j => rec.b[j * 5 + o], [from, to] = seg;
  const judge = (a, b) => {
    if (b - a < 500) return;
    let zero = 0, min = 255; for (let j = a; j < b; j++) { const x = at(j); if (x === 0) zero++; if (x < min) min = x; }
    if (zero / (b - a) >= 0.98) clean++; if (min > 5) stuck++;
  };
  for (let j = from; j < to; j++) { const x = at(j); if (x > max) max = x; if (x === 0 && max >= 200) { cur++; if (cur > back) back = cur; } else cur = 0; }
  for (let k = from; k < to;) {
    while (k < to && at(k) < 200) k++; if (k >= to) break;
    let peak = 0; while (k < to && at(k) > 20) peak = Math.max(peak, at(k++));
    peaks.push(peak);
    const a = k; while (k < to && at(k) <= 20) k++;
    if (!offSeg) judge(a + 75, k);
  }
  if (offSeg) judge(offSeg[0] + 75, offSeg[1]);
  const presses = peaks.length;
  return { v: presses < 2 ? 'INSUFFICIENT' : max < 250 ? 'FAIL' : clean > 0 ? 'OK' : stuck > 0 ? 'FAIL' : 'CHECK', max, presses, peaks, clean, stuck, varies: max >= 250 && peaks.some(p => p < 250), backSec: back / HZ };
}

export const TOUCH = {
  ds4: { left: 100, right: 1800, top: 100, bottom: 840, w: 1919, h: 942 }, // v2 limits
  ds5: { left: 100, right: 1800, top: 100, bottom: 960, w: 1919, h: 1079 }, // the same share of a taller touchpad
};
export function touchCheck(rec, [from, to]) {
  let touches = 0, two = 0, down = false, xmin = 1e9, xmax = -1, ymin = 1e9, ymax = -1;
  for (let j = from; j < to; j++) {
    const fl = rec.tp[j * 3], x = rec.tp[j * 3 + 1], y = rec.tp[j * 3 + 2];
    if (fl & 1) { if (!down) { touches++; down = true; } xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); ymin = Math.min(ymin, y); ymax = Math.max(ymax, y); } else down = false;
    if ((fl & 3) === 3) two++;
  }
  const E = TOUCH[rec.family] ?? TOUCH.ds4;
  return { v: touches === 0 ? 'INSUFFICIENT' : (xmin > E.left || xmax < E.right || ymin > E.top || ymax < E.bottom) ? 'CHECK EDGES' : two === 0 ? 'CHECK 2-FINGER' : 'OK',
    touches, two, x: touches ? [xmin, xmax] : null, y: touches ? [ymin, ymax] : null, size: [E.w, E.h] };
}

// Motion sensors. The scales are nominal, as in dualshock-tools, which also set perSecond and swing.
export const MOTION = {
  dps: 14.31, g: 8192,           // raw counts per degree/s and per g
  perSecond: 120, swing: 0.5,    // an axis works when it turns this fast, or gravity moves this much through it
  gravity: [0.8, 1.2],           // total at rest, in g
  drift: 20, noise: 2,           // degrees/s at rest that are worth a look. First guesses: #17, which works, has 1.6 and 0.3
  deadTurn: 10, deadSwing: 0.05, // an axis that moves less than this while the others work is dead
};
const AXES = ['X', 'Y', 'Z'];
// still: step A, moved: step H.
export function motionCheck(rec, still, moved) {
  if (!rec.motion) return { v: 'NOT RECORDED' };
  const M = MOTION, column = ([from, to], c) => { const a = new Float64Array(to - from); for (let k = 0; k < a.length; k++) a[k] = rec.m[(from + k) * 6 + c] / (c < 3 ? M.dps : M.g); return a; };
  const span = a => { let lo = Infinity, hi = -Infinity; for (const x of a) { if (x < lo) lo = x; if (x > hi) hi = x; } return [lo, hi]; };
  const r = { v: 'INSUFFICIENT', faults: [], notes: [], missing: [] }; let bias = [0, 0, 0];
  if (still && still[1] - still[0] >= 2 * HZ) {
    const cols = [0, 1, 2, 3, 4, 5].map(c => column(still, c)), mid = cols.map(med);
    bias = mid.slice(0, 3); r.drift = Math.max(...bias.map(Math.abs)); r.gravity = Math.hypot(...mid.slice(3));
    r.noise = Math.max(...cols.slice(0, 3).map((a, i) => { const d = a.map(x => Math.abs(x - bias[i])).sort(); return d[Math.floor(d.length * 0.95)]; }));
    // A working sensor is never perfectly still: not one count of noise in 2 s or more means that it is not measuring.
    for (const [name, at] of [['gyroscope', 0], ['accelerometer', 3]]) if (cols.slice(at, at + 3).every(a => { const [lo, hi] = span(a); return lo === hi; })) r.faults.push(`${name} frozen`);
    if (!r.faults.length && (r.gravity < M.gravity[0] || r.gravity > M.gravity[1])) r.faults.push(`gravity reads ${r.gravity.toFixed(2)} g`);
    if (r.drift > M.drift) r.notes.push('high gyro drift');
    if (r.noise > M.noise) r.notes.push('restless at rest');
  }
  if (moved) {
    const turn = [0, 1, 2].map(c => { const [lo, hi] = span(column(moved, c)); return Math.max(hi - bias[c], bias[c] - lo); }), swing = [3, 4, 5].map(c => { const [lo, hi] = span(column(moved, c)); return hi - lo; });
    Object.assign(r, { turn, swing });
    const works = [...turn.map(x => x >= M.perSecond), ...swing.map(x => x >= M.swing)], names = [...AXES.map(a => `gyro ${a}`), ...AXES.map(a => `accel ${a}`)];
    // The other axes of both sensors moved, so the controller really was turned about.
    const moving = works.filter(Boolean).length >= 4;
    works.forEach((ok, i) => { if (ok) return; if (moving && (i < 3 ? turn[i] < M.deadTurn : swing[i - 3] < M.deadSwing)) r.faults.push(`${names[i]} dead`); else r.missing.push(names[i]); });
  }
  r.v = r.faults.length ? 'FAIL' : r.drift === undefined || !moved || r.missing.length ? 'INSUFFICIENT' : r.notes.length ? 'CHECK' : 'OK';
  return r;
}

// What the person answered in steps I, J and K. A headphone jack that plays but was not seen as plugged in is a DS5 fault;
// for the DS4 that signal is not confirmed, so it only gets a remark.
export const PARTS = {
  vibration: { step: 'I', parts: { ds4: ['vibrationLeft', 'vibrationRight'], ds5: ['vibrationLeft', 'vibrationRight'] } },
  lights: { step: 'J', parts: { ds4: ['lightBar'], ds5: ['lightBar', 'playerLights', 'muteLight'] } },
  headphones: { step: 'K', parts: { ds4: ['sound'], ds5: ['jackDetected', 'sound'] } },
};
export const PART_NAME = { vibrationLeft: 'left motor', vibrationRight: 'right motor', lightBar: 'light bar', playerLights: 'player lights', muteLight: 'mute light', jackDetected: 'jack not detected', sound: 'no sound' };
// A tone that never reached the controller says nothing about its jack: answers.toneProblem tells why it did not play, and is
// empty when it did. A V1 is no USB sound card at all: it has one USB interface, for buttons, where a V2 also has three for audio.
export const hasUsbAudio = model => model !== 'V1';
export function answerCheck(rec, name) {
  const parts = PARTS[name].parts[rec.family] ?? PARTS[name].parts.ds4, got = rec.answers ?? {};
  if (name === 'headphones') {
    const silent = !hasUsbAudio(rec.model), why = silent ? `V1 does not play USB audio on this computer${got.jackDetected === undefined ? '' : `, plug ${got.jackDetected ? '' : 'not '}detected`}` : got.sound === false && got.toneProblem;
    if (why && !(parts.includes('jackDetected') && got.jackDetected === false)) return { v: 'NOT TESTED', bad: [], open: ['sound'], undetected: false, note: why };
  }
  const bad = parts.filter(p => got[p] === false), open = parts.filter(p => got[p] === undefined);
  return { v: bad.length ? 'FAIL' : open.length ? 'NOT TESTED' : 'OK', bad, open, undetected: name === 'headphones' && got.sound === true && got.jackDetected === false,
    note: name === 'headphones' && got.sound === false && got.toneProblem === '' ? 'the tone played, but was not heard' : '' };
}

const RANK = { FAIL: 4, CALIBRATE: 3, BORDERLINE: 2, INSUFFICIENT: 1, OK: 0 };
const VERDICT = { FAIL: 'REPLACE', CALIBRATE: 'CALIBRATE THEN RETEST', BORDERLINE: 'BORDERLINE', INSUFFICIENT: 'INCOMPLETE', OK: 'PASS' };

// Calibration only helps when the stick rests and lands in one and the same place off centre. If only one check says so,
// the stick is BORDERLINE, or INCOMPLETE when the other check had too little data.
function offsetVerdict(position, landing) {
  if (position.v === 'INSUFFICIENT' || landing.v === 'INSUFFICIENT') return 'INSUFFICIENT';
  const same = Math.hypot(position.mean[0] - landing.mean[0], position.mean[1] - landing.mean[1]) <= REST_POSITION.agree;
  return position.v === 'CALIBRATE' && landing.v === 'CALIBRATE' && same ? 'CALIBRATE' : 'BORDERLINE';
}

export function analyze(rec) {
  const all = lastSession(rec), n = all[1] - all[0];
  if (n < 500) return { error: `Not enough data (${n} samples). Connect the controller and collect some more.`, samples: n };
  const sec = (rec.t[all[1] - 1] - rec.t[all[0]]) / 1000;
  const steps = pickSteps(rec, all), code = id => STEPS.find(s => s.id === id).code;
  // Segments of the given steps, or the whole session when none of them was recorded.
  const use = (...ids) => { const s = ids.map(id => steps.get(code(id))).filter(Boolean); return s.length ? s : [all]; };
  const redo = new Set();

  const stick = (side, off, mask) => {
    const drift = driftCheck(rec, steps.get(code('A')), off), home = drift?.steady ? [drift.x, drift.y] : [0, 0];
    const edge = use(`C-${side}`, `D-${side}`), windows = quietWindows(rec, all, side, off, home), position = positionCheck(windows);
    if (drift) {
      position.drift = drift.radius;
      if (!drift.steady) position.v = 'FAIL';
      else if (position.v === 'INSUFFICIENT') { position.unseated = drift.worst > REST_POSITION.worstCalibrate; position.v = position.unseated ? 'FAIL' : 'CALIBRATE'; position.mean = home; }
    }
    const centre = position.spread <= REST_POSITION.spreadCalibrate || (position.spread === undefined && position.v === 'CALIBRATE') ? position.mean : [0, 0];
    const checks = {
      position, rest: jitterCheck(rec, windows.map(w => [w.from, Math.max(w.from, w.to - 75)]), off, mask), landing: landingCheck(rec, use(`B-${side}`), off, centre),
      twitch: twitchCheck(rec, edge, off), circle: circleCheck(rec, edge, off), click: clickCheck(rec, use(`E-${side}`), mask),
    };
    const from = { position: 'A', rest: 'A', landing: `B-${side}`, twitch: `D-${side}`, circle: `C-${side}`, click: `E-${side}` };
    for (const c in checks) if (checks[c].v === 'INSUFFICIENT' && !(drift && position.v === 'FAIL' && (c === 'rest' || c === 'landing'))) redo.add(from[c]);
    if (checks.position.v === 'INSUFFICIENT') redo.add(`B-${side}`); // a new window needs the stick to be used in between
    const offset = offsetVerdict(checks.position, checks.landing);
    const worst = Object.values(checks).map(c => c.v === 'CALIBRATE' ? offset : c.v).reduce((a, v) => RANK[v] > RANK[a] ? v : a, 'OK');
    return { verdict: VERDICT[worst], checks };
  };
  const left = stick('left', 0, 0x40), right = stick('right', 2, 0x80);
  const buttons = buttonCheck(rec, all), off = steps.get(code('F-release'));
  const l2 = triggerCheck(rec, all, 3, off), r2 = triggerCheck(rec, all, 4, off), touch = touchCheck(rec, use('G')[0]);
  if (buttons.missing.length) redo.add('F-buttons');
  for (const t of [l2, r2]) { if (t.v === 'INSUFFICIENT') redo.add('F-triggers'); if (t.v === 'CHECK') redo.add('F-release'); }
  if (touch.v !== 'OK') redo.add('G');
  const motion = motionCheck(rec, steps.get(code('A')), steps.get(code('H')));
  if (motion.v === 'INSUFFICIENT') { if (motion.drift === undefined) redo.add('A'); if (!motion.turn || motion.missing.length) redo.add('H'); }
  const [vibration, lights, headphones] = ['vibration', 'lights', 'headphones'].map(n => answerCheck(rec, n));
  // The headphone step is left out here, because not everyone has headphones at hand.
  if (rec.motion) for (const [n, c] of [['vibration', vibration], ['lights', lights]]) if (c.v === 'NOT TESTED') redo.add(PARTS[n].step);
  return { family: rec.family ?? 'ds4', samples: n, sec, hz: n / sec, markers: steps.size, of: rec.motion ? STEPS.length : OLD_STEPS, left, right, buttons, l2, r2, touch, motion, vibration, lights, headphones,
    redo: STEPS.filter(s => redo.has(s.id)).map(s => s.id) };
}
