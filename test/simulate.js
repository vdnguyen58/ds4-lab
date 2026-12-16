// Simulated controllers: the stick model from the original ds4-tester-synthetic-tests.js.
import { Recording } from '../js/recording.js';

export function rng(seed) { let s = seed; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; }

// markers: true also writes the step marker a guided run would give each sample. Parts of the run that are not a
// guided step keep marker 0.
export function simulate(opts = {}, { markers = false } = {}) {
  const rec = new Recording(), r = rng(opts.seed || 1); let t = 0, step = 0;
  const push = (L, R, btn = [8, 0, 0, 0, 0]) => {
    const c = v => Math.max(0, Math.min(255, Math.round(v)));
    rec.push(t, { v: [c(L[0]), c(L[1]), c(R[0]), c(R[1])], b: btn, tp: [0, 0, 0] }, markers ? step : 0); t += 4;
  };
  const model = side => opts[side] || {};
  const rest = (side, base) => { const j = model(side).restJitter || 1; return [base[0] + (r() - 0.5) * 2 * j, base[1] + (r() - 0.5) * 2 * j]; };
  // A constant offset is there from the start (the original began at centre, before the first flick).
  const home = side => { const o = model(side).offset || [0, 0]; return [128 + o[0], 128 + o[1]]; };
  let landL = home('L'), landR = home('R');
  const seg = (n, fL, fR, btn) => { for (let k = 0; k < n; k++) push(fL(k), fR(k), btn ? btn(k) : undefined); };
  const out = (side, x, y) => {
    const m = model(side); let X = 128 + x * 127, Y = 128 + y * 127;
    if (m.twitch && r() < m.twitch / 250) { if (r() < 0.5) X += 9; else Y -= 9; }
    return [X + (r() - 0.5) * 1.5, Y + (r() - 0.5) * 1.5];
  };
  const land = (side, dx, dy) => { const m = model(side); if (m.offset) return [128 + m.offset[0], 128 + m.offset[1]]; if (m.wander) return [128 + dx * m.wander, 128 + dy * m.wander]; if (m.slop) return [128 + dx * m.slop, 128 + dy * m.slop]; return [128 + (r() - 0.5) * 3, 128 + (r() - 0.5) * 3]; };
  const restL = () => rest('L', landL), restR = () => rest('R', landR);

  step = 1; seg(1500, restL, restR);
  for (const side of ['L', 'R']) for (let d = 0; d < 8; d++) {
    step = side === 'L' ? 2 : 3;
    const a = d * Math.PI / 4, x = Math.cos(a), y = -Math.sin(a);
    seg(40, k => side === 'L' ? out('L', x * k / 40, y * k / 40) : restL(), k => side === 'R' ? out('R', x * k / 40, y * k / 40) : restR());
    seg(60, () => side === 'L' ? out('L', x, y) : restL(), () => side === 'R' ? out('R', x, y) : restR());
    const lp = land(side, Math.sign(x) * (Math.abs(x) > 0.3 ? 1 : 0), Math.sign(y) * (Math.abs(y) > 0.3 ? 1 : 0));
    if (side === 'L') landL = lp; else landR = lp;
    seg(250, restL, restR);
  }
  for (const side of ['L', 'R']) {
    step = side === 'L' ? 4 : 5;
    const weak = k => (model('L').weak && Math.cos(k / 200) > 0.9) ? 0.8 : 1;
    seg(3750, k => side === 'L' ? out('L', Math.cos(k / 200) * weak(k), -Math.sin(k / 200) * weak(k)) : restL(), k => side === 'R' ? out('R', Math.cos(k / 200), -Math.sin(k / 200)) : restR());
    step = 0; seg(250, restL, restR);
  }
  for (const [mask, side] of [[0x40, 'L'], [0x80, 'R']]) for (let c = 0; c < 10; c++) {
    step = side === 'L' ? 8 : 9;
    const ch = model(side).chatter && c % 3 === 0;
    seg(40, restL, restR, k => [8, (k > 2 && !(ch && k >= 5 && k < 7)) ? mask : 0, 0, 0, 0]);
    seg(60, restL, restR);
  }
  step = 11;
  for (const o of [3, 4]) for (let c = 0; c < 3; c++) {
    seg(50, restL, restR, k => { const b = [8, 0, 0, 0, 0]; b[o] = Math.min(255, k * 12); b[1] |= b[o] > 0 ? (o === 3 ? 4 : 8) : 0; return b; });
    seg(200, restL, restR);
  }
  step = 12; seg(markers ? 750 : 0, restL, restR);
  return rec;
}

export const CASES = {
  'healthy both': [{}, 'PASS', 'PASS'],
  // The default model lands within 0.012 of centre; this one wanders a little more and must still pass.
  'healthy, rests within 0.02 everywhere': [{ L: { wander: 2.5 }, R: { wander: 2.5 } }, 'PASS', 'PASS'],
  'R jitter at rest (#3 right)': [{ R: { restJitter: 15 } }, 'PASS', 'REPLACE', 'rest'],
  'L edge twitch 15/s (#3 left)': [{ L: { twitch: 15 } }, 'REPLACE', 'PASS', 'twitch'],
  'L constant offset (#1 left)': [{ L: { offset: [-8, -3] } }, 'CALIBRATE THEN RETEST', 'PASS', 'landing'],
  'R return slop 0.11 (#10 right)': [{ R: { slop: 14 } }, 'PASS', 'REPLACE', 'landing'],
  'L3 chatter (#2)': [{ L: { chatter: true } }, 'REPLACE', 'PASS', 'click'],
  'L weak spot at right (short reach)': [{ L: { weak: true } }, 'REPLACE', 'PASS', 'circle'],
};
