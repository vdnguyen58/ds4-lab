// Analysis result -> report text or JSON. Pure, no DOM.
// The agent's browser tool blocks output that looks like a URL query string, so no report contains "=", "&" or "?".

import { stepById } from './steps.js';
import { PART_NAME } from './analysis.js';

const f2 = x => (x >= 0 ? '+' : '') + x.toFixed(2);
const clean = s => s.replace(/[=&?]/g, ' ');

export function header(meta) {
  const d = meta.device || {};
  return `UNIT ${meta.label || 'unlabelled'} | session ${meta.id ?? '-'} | ${d.model ? [d.model, d.board, d.pid, d.bus].filter(Boolean).join(' ') : 'no device info'}`;
}

// The DS5 limits are the DS4 ones until enough real DS5s have been measured.
const remarks = a => a.family !== 'ds5' ? '' : ` | limits provisional${Math.abs(a.hz - 250) > 25 ? ', RATE NOT 250' : ''}`;

// detail: false gives one line per check, with only the main number when it is OK, and stays under 1000 characters, where the agent's browser tool cuts output
// off. true adds the individual numbers, the wanted values and what to do in each step to redo.
export function reportText(a, meta = {}, detail = false) {
  if (detail) return build(a, meta, true, 99);
  let text; for (const positions of [6, 3, 0]) { text = build(a, meta, false, positions); if (text.length < 1000) return text; }
  return text.replace(/^(  [^|\n]+: OK) \|.*$/gm, '$1'); // still too long: a passing stick check needs no number
}

// positions: how many rest positions to list per stick; 0 also gives failing checks only their main number.
function build(a, meta, detail, positions) {
  if (a.error) return clean(`${header(meta)}\n${a.error}`);
  const L = [`${header(meta)} | ${a.sec.toFixed(0)} s at ${a.hz.toFixed(0)} Hz | ${a.markers ? `${a.markers} of ${a.of} steps` : 'no steps'}${remarks(a)}`];
  const full = c => detail || (positions > 0 && c.v !== 'OK');
  const want = s => detail ? ` (want ${s})` : '';
  for (const [name, s, btn] of [['LEFT', a.left, 'L3'], ['RIGHT', a.right, 'R3']]) {
    const { position, rest, landing, twitch, circle, click } = s.checks;
    L.push(`${name} STICK: ${s.verdict}`);
    const at = position.windows.map(w => `(${f2(w.x)},${f2(w.y)})`), cut = at.length > positions;
    L.push(`  rest position: ${position.v} | ${position.drift ? `${Math.round(position.drift * 100)}% OFF CENTRE with hands off, ` : ''}${at.length} windows, ${position.sec.toFixed(0)} s${position.spread === undefined ? '' : `, worst ${position.worst.toFixed(3)}, spread ${position.spread.toFixed(3)} (${position.axis})`}${position.worn ? `, worn centring${detail ? ': rests in a different place after each use' : ''}` : ''}${position.unseated ? ', TOO FAR OFF to calibrate, check the module is seated' : ''}${want('worst 0.05 or less, spread 0.04 or less')}${at.length && positions && full(position) ? ` | ${at.slice(0, positions).join(' ')}${cut ? ' ...' : ''}` : ''}`);
    L.push(`  rest jitter: ${rest.v} | ${rest.rate.toFixed(2)} per s${detail ? ` (${rest.big.toFixed(2)} of 4 counts or more)` : ''}, range ${rest.range}${detail ? ` (${rest.median ? 'median' : '90th percentile'} of ${rest.slices} slices)` : ''}${full(rest) ? `, ${rest.sec.toFixed(0)} s` : ''}${want('0.3 per s or less, 3 counts or less, 10 s or more')}`);
    L.push(`  landing: ${landing.v} | ${landing.land.length} of ${landing.pushes}${landing.worst === undefined ? '' : `, worst ${landing.worst.toFixed(3)}${detail || ['CALIBRATE', 'FAIL'].includes(landing.v) ? `, mean (${f2(landing.mean[0])}, ${f2(landing.mean[1])})` : ''}${full(landing) ? `, spread ${landing.spread.toFixed(3)}` : ''}${landing.offset ? ', SAME SPOT' : ''}`}${want('0.05 or less')}`);
    if (detail && landing.land.length) L.push('    ' + landing.land.map(q => `${q.from}(${f2(q.x)},${f2(q.y)})`).join(' '));
    const dirs = Object.entries(twitch.dirs).sort((p, q) => q[1] - p[1]);
    L.push(`  edge twitch: ${twitch.v} | ${twitch.rate.toFixed(1)} per s${full(twitch) ? `, ${twitch.sec.toFixed(0)} s` : ''}${dirs.length && full(twitch) ? `, ${detail ? 'by direction' : 'most at'} ${dirs.slice(0, detail ? 8 : 2).map(([d, c]) => `${d} ${c}`).join(' ')}` : ''}${want('0.5 per s or less')}`);
    if (circle.v === 'INSUFFICIENT') L.push(`  circle: ${circle.v} | ${circle.sectors} of 36 sectors`);
    else {
      const sh = circle.short, list = sh.slice(0, detail ? 36 : positions ? 3 : 1).map(q => `${q.deg}deg ${q.r.toFixed(2)}`).join(', ');
      L.push(`  circle: ${circle.v} | min ${circle.min.toFixed(2)}${full(circle) ? `, max ${circle.max.toFixed(2)}` : ''}, ${circle.square ? 'square-ish' : 'round'}${full(circle) ? ` ${circle.shape.toFixed(2)}` : ''}${sh.length ? `, SHORT in ${sh.length}: ${list}${!detail && sh.length > (positions ? 3 : 1) ? ' ...' : ''}` : ''}${want('0.95 or more everywhere')}`);
    }
    L.push(`  ${btn}: ${click.v} | ${click.real} presses${full(click) ? `, ${click.chatter} chatter` : ''}${detail ? `, hold ms ${click.holds.map(h => h.toFixed(0)).join(' ')}` : ''}`);
  }
  const b = a.buttons;
  L.push(`BUTTONS: ${b.missing.length ? `NOT SEEN | ${detail || b.missing.length < 9 ? b.missing.join(' ') : `${b.missing.length} of ${b.total}`}` : `OK | all ${b.total} seen`}`);
  if (detail) L.push('    ' + Object.entries(b.count).map(([n, c]) => `${n} ${c}`).join(', '));
  for (const [name, t] of [['L2', a.l2], ['R2', a.r2]]) L.push(`${name}: ${t.v} | ${t.presses ? `presses ${t.peaks.slice(0, detail ? 99 : 8).join(' ')}${!detail && t.presses > 8 ? ` ... max ${t.max}` : ''}${t.varies ? ' (press force varies)' : ''}` : `no full press, max ${t.max}`} | back to 0 for ${t.backSec.toFixed(1)} s${t.stuck ? ', STAYS ABOVE 5 (finger on it, redo F-release)' : ''}${want('one press of 250 or more and a clean 0')}`);
  const tp = a.touch;
  L.push(`TOUCHPAD: ${tp.v} | ${full(tp) ? `${tp.touches} touches, ` : ''}2-finger ${tp.two ? 'seen' : 'not seen'}${tp.x && (detail || tp.v !== 'OK') ? `, x ${tp.x.join('-')} of 0-${tp.size[0]}, y ${tp.y.join('-')} of 0-${tp.size[1]}` : ''}`);
  const m = a.motion, n1 = x => x.toFixed(1), xyz = (v, f) => v.map((x, i) => `${'XYZ'[i]} ${f(x)}`).join(' ');
  if (m.v !== 'NOT RECORDED') {
    const what = [...m.faults, ...m.notes, m.missing.length === 6 ? 'not moved' : m.missing.length && `not moved enough: ${m.missing.join(', ')}`].filter(Boolean);
    L.push(`MOTION: ${m.v}${m.gravity === undefined ? '' : ` | gravity ${m.gravity.toFixed(2)} g, gyro drift ${n1(m.drift)}${detail ? `, noise ${n1(m.noise)}` : ''}`}${what.length ? ` | ${what.join(', ')}` : ''}${want('gravity 0.8 to 1.2 g, every axis turned at 120 degrees per s and tilted through 0.5 g')}`);
    if (detail && m.turn) L.push(`    turned ${xyz(m.turn, x => x.toFixed(0))} degrees per s, tilted ${xyz(m.swing, n1)} g`);
    // Those with the same result and nothing to add share a line.
    const lines = new Map();
    for (const [name, c] of [['VIBRATION', a.vibration], ['LIGHTS', a.lights], ['HEADPHONE JACK', a.headphones]]) {
      const end = `: ${c.v}${c.bad.length ? ` | ${c.bad.map(p => PART_NAME[p]).join(', ')}` : c.undetected ? ' | plays, but plugging in was not detected' : ''}${c.note ? `${c.bad.length ? ', ' : ' | '}${c.note}` : ''}`;
      lines.set(end, [...(lines.get(end) ?? []), name]);
    }
    for (const [end, names] of lines) L.push(names.join(', ') + end);
  } else if (detail) L.push('MOTION, VIBRATION, LIGHTS, HEADPHONE JACK: not in this recording');
  if (a.redo.length) L.push('TO REDO: ' + (detail ? a.redo.map(id => `${id} (${stepById(id).todo})`).join('; ') : a.redo.join(' ')));
  return clean(L.join('\n'));
}

// What a DS5 told about itself, one topic per line, also under 1000 characters.
export function controllerText(device) {
  const d = device?.details; if (!d) return 'No controller info. Only a DS5 has it.';
  const L = [`CONTROLLER: ${d.clone ? 'POSSIBLE CLONE' : 'DS5'} | ${[d.board, d.color, d.serial && `serial ${d.serial}`].filter(Boolean).join(', ')}`];
  if (d.clone) L.push(`  why: ${d.clone}. Do not calibrate it`);
  if (d.firmware) L.push(`FIRMWARE: ${d.firmware}, update ${d.update}`);
  if (d.batteryV) L.push(`BATTERY: ${d.batteryV.toFixed(2)} V`);
  if (d.sticks) for (const side of ['left', 'right']) { const s = d.sticks[side]; L.push(`STICK NUMBERS ${side}: edges ${s.left} ${s.top} ${s.right} ${s.bottom} (left top right bottom), centre ${s.centreX} ${s.centreY}`); }
  const u = d.usage;
  if (u) {
    const t = u.roundTrips, e = u.errors, most = Object.entries(u.presses).filter(([n]) => !['Touch', 'L3', 'R3'].includes(n)).sort((p, q) => q[1] - p[1]).slice(0, 6);
    L.push(`USAGE: ${u.hours.on} h on, ${u.hours.charging} h charging, ${u.charges} charges, USB ${u.usbConnections}, Bluetooth ${u.bluetoothConnections}`);
    L.push(`STICK TRAVEL: left X ${t.leftX} Y ${t.leftY}, right X ${t.rightX} Y ${t.rightY} round trips`);
    L.push(`PRESSES: most ${most.map(([n, c]) => `${n} ${c}`).join(', ')}, L3 ${u.presses.L3}, R3 ${u.presses.R3}`);
    L.push(`ERRORS: charge voltage ${e.chargeVoltage}, charge temperature ${e.chargeTemperature}, charge power ${e.chargePower}, sub-CPU start ${e.subCpuStart}`);
  }
  if (d.note) L.push(`NOTE: ${d.note}`);
  return clean(L.join('\n'));
}

export function reportJson(a, meta = {}) {
  const { id, label, startedAt, device } = meta;
  const round = (k, v) => typeof v === 'number' ? Math.round(v * 1000) / 1000 : typeof v === 'string' ? clean(v) : v;
  return JSON.stringify({ session: id, label, startedAt, device, ...a }, round);
}
