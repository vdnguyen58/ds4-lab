// Drawing and DOM updates. No state of its own apart from the stick traces.
import { nv, pressed, buttonsOf, TOUCH, MOTION } from './analysis.js';
import { nameOf } from './parser.js';
import { STEPS } from './steps.js';

export const $ = id => document.getElementById(id);
export const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
export const set = (e, text) => { if (e.textContent !== text) e.textContent = text; };

// ---------- live view ----------
const reach = { left: new Float32Array(72), right: new Float32Array(72) }; // furthest point per 5 degrees
export function resetTraces() { reach.left.fill(0); reach.right.fill(0); }
export function track(s) {
  for (const [side, o] of [['left', 0], ['right', 2]]) {
    const x = nv(s.v[o]), y = nv(s.v[o + 1]), r = Math.hypot(x, y); if (r < 0.5) continue;
    const i = Math.floor(((Math.atan2(y, x) / (2 * Math.PI) + 1) % 1) * 72) % 72; if (r > reach[side][i]) reach[side][i] = r;
  }
}

let colors = {};
export function readColors() {
  const probe = el('i'); document.body.append(probe);
  for (const c of ['ink', 'dim', 'line', 'accent', 'good']) { probe.style.color = `var(--${c})`; colors[c] = getComputedStyle(probe).color; }
  probe.remove();
}

function surface(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight, p = devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * p) || canvas.height !== Math.round(h * p)) { canvas.width = Math.round(w * p); canvas.height = Math.round(h * p); }
  const g = canvas.getContext('2d'); g.setTransform(p, 0, 0, p, 0, 0); g.clearRect(0, 0, w, h);
  return [g, w, h];
}

function scope(canvas, x, y, zoom, trace) {
  const [g, w, h] = surface(canvas), cx = w / 2, cy = h / 2, R = w * 0.46 * zoom;
  const ring = (r, color) => { g.strokeStyle = color; g.lineWidth = 1.5; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke(); };
  g.strokeStyle = colors.line; g.lineWidth = 1; g.beginPath(); g.moveTo(0, cy); g.lineTo(w, cy); g.moveTo(cx, 0); g.lineTo(cx, h); g.stroke();
  if (zoom === 1) {
    ring(R, colors.dim);
    g.fillStyle = colors.good;
    trace.forEach((r, i) => { if (!r) return; const a = (i + 0.5) / 72 * 2 * Math.PI; g.beginPath(); g.arc(cx + Math.cos(a) * r * R, cy + Math.sin(a) * r * R, 2, 0, 7); g.fill(); });
  } else ring(0.05 * R, colors.dim); // the landing limit
  const clamp = v => Math.max(6, Math.min(w - 6, v));
  g.fillStyle = colors.accent; g.beginPath(); g.arc(clamp(cx + x * R), clamp(cy + y * R), 7, 0, 7); g.fill();
  g.fillStyle = colors.dim; g.font = `${Math.max(12, w * 0.07)}px system-ui`; g.fillText(zoom === 1 ? '1x' : '10x, ring 0.05', 7, h - 8);
}

let lights = {}, family = '';
// The buttons and touchpad of the connected controller.
export function setFamily(f) {
  if (f === family) return;
  family = f; lights = {};
  for (const b of buttonsOf(f)) { lights[b] = el('span', { textContent: b }); lights[b].dataset.testid = `button-${b}`; }
  $('buttons').replaceChildren(...Object.values(lights));
}
export function buildStatic(onStep) {
  setFamily('ds4');
  for (const s of STEPS) { const b = el('button', { textContent: `${s.id}: ${s.title}`, id: `step-${s.id}`, onclick: () => onStep(s.id) }); b.dataset.testid = b.id; $('steps').append(b); }
}

export function drawLive(s) {
  for (const [side, o] of [['left', 0], ['right', 2]]) {
    const x = nv(s.v[o]), y = nv(s.v[o + 1]);
    scope($(`${side}-full`), x, y, 1, reach[side]); scope($(`${side}-zoom`), x, y, 10);
  }
  const [g, w, h] = surface($('touch')); g.fillStyle = colors.accent;
  if (s.tp[0] & 1) { g.beginPath(); g.arc(s.tp[1] / TOUCH[family].w * w, s.tp[2] / TOUCH[family].h * h, 8, 0, 7); g.fill(); }
}

export function showValues(s) {
  const f = v => (v >= 0 ? '+' : '') + v.toFixed(3);
  for (const [side, o] of [['left', 0], ['right', 2]]) {
    const x = nv(s.v[o]), y = nv(s.v[o + 1]);
    set($(`${side}-values`), `x ${f(x)} (${s.v[o]})  y ${f(y)} (${s.v[o + 1]})  radius ${Math.hypot(x, y).toFixed(3)}`);
  }
  for (const [id, i] of [['l2', 3], ['r2', 4]]) { $(id).value = s.b[i]; set($(`${id}-value`), String(s.b[i])); }
  const on = pressed(s.b, 0, family); for (const b in lights) lights[b].classList.toggle('on', on.includes(b));
  set($('touch-values'), `Touchpad: ${s.tp[0] & 1 ? `x ${s.tp[1]} y ${s.tp[2]}` : 'no finger'}${(s.tp[0] & 3) === 3 ? ', 2 fingers' : ''}`);
  const m = s.m, n = (x, d) => (x >= 0 ? '+' : '') + x.toFixed(d);
  set($('motion-values'), `Gyro ${m.slice(0, 3).map(x => n(x / MOTION.dps, 0)).join(' ')} deg/s, accel ${m.slice(3).map(x => n(x / MOTION.g, 2)).join(' ')} g. Headphone jack: ${s.jack ? 'plugged in' : 'empty'}`);
}

// ---------- guide ----------
export function showGuide(step, outcome) {
  $('guide').hidden = !step.running;
  for (const s of STEPS) $(`step-${s.id}`).className = step.id === s.id ? 'current' : outcome[s.id] || '';
  if (!step.running) return;
  set($('step-title'), `Step ${step.number} of ${step.of}: ${step.title}${step.attempt > 1 ? ` (attempt ${step.attempt})` : ''}`);
  set($('step-prompt'), step.prompt); set($('step-detail'), step.detail);
  set($('step-countdown'), step.countdown === null ? '' : step.countdown.toFixed(step.countdown < 10 ? 1 : 0));
  $('step-progress').value = step.percent;
  $('answers').hidden = !step.ask;
}

// ---------- report ----------
const COLOR = { PASS: 'good', OK: 'good', BORDERLINE: 'warn', CHECK: 'warn', 'CHECK EDGES': 'warn', 'CHECK 2-FINGER': 'warn', 'NOT SEEN': 'warn', WORN: 'warn', INVALID: 'bad', INCOMPLETE: 'dim', INSUFFICIENT: 'dim', 'NOT TESTED': 'dim', 'CALIBRATE THEN RETEST': 'cal', CALIBRATE: 'cal', REPLACE: 'bad', FAIL: 'bad' };
// Colours the verdict words; the text content stays exactly the plain report.
export function showReport(text) { if ($('report').textContent !== text) $('report').replaceChildren(...coloured(text)); }
export function coloured(text) {
  return text.split('\n').flatMap((line, i) => {
    const nl = i ? ['\n'] : [], m = /^(\s*[^:|]+: (?:\d+% \| )?)([A-Z0-9 -]+?)(?= \||$)/.exec(line);
    return m && COLOR[m[2]] ? [...nl, m[1], el('b', { className: COLOR[m[2]], textContent: m[2] }), line.slice(m[0].length)] : [...nl, line];
  });
}

export function showController(text) { $('controller').hidden = !text; set($('controller-info'), text); }

// ---------- sessions ----------
export function showSessions(list, { current, shown, on }) {
  $('sessions').replaceChildren(...(list.length ? list : [null]).map(s => {
    if (!s) return el('li', { textContent: 'None yet. Run a test to save the first one.' });
    const live = s.id === current, state = live ? 'collecting now' : s.endedAt ? '' : 'interrupted, data kept';
    const button = (name, text, act) => { const b = el('button', { textContent: text }); b.dataset.testid = `${name}-${s.id}`; b.onclick = () => act(b); return b; };
    const li = el('li', { className: s.id === shown ? 'shown' : '' },
      el('div', { className: 'name' }, `${s.id}. ${s.label || 'unlabelled'}`, el('small', { textContent: [new Date(s.startedAt).toLocaleString(), s.device ? `${nameOf(s.device)}${s.device.board ? ` ${s.device.board}` : ''}` : '', `${Math.round(s.n / 250)} s`, state].filter(Boolean).join(', ') })),
      button('show', 'Show report', () => on.show(s.id)), button('csv', 'Save CSV', () => on.save(s.id, 'csv')), button('json', 'Save JSON', () => on.save(s.id, 'json')));
    li.dataset.testid = `session-${s.id}`;
    // Two clicks instead of a dialog: a dialog would block the agent's browser.
    if (!live) li.append(button('delete', 'Delete', b => { if (b.classList.contains('confirm')) return on.remove(s.id); b.classList.add('confirm'); b.textContent = 'Click again to delete'; setTimeout(() => { b.classList.remove('confirm'); b.textContent = 'Delete'; }, 4000); }));
    return li;
  }));
}
