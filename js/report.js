// Analysis result -> report text or JSON. Pure, no DOM.
// The agent's browser tool blocks output that looks like a URL query string, so no report contains "=", "&" or "?".

import { stepById } from './steps.js';

const f2 = x => (x >= 0 ? '+' : '') + x.toFixed(2);
const clean = s => s.replace(/[=&?]/g, ' ');

export function header(meta) {
  const d = meta.device || {};
  return `UNIT ${meta.label || 'unlabelled'} | session ${meta.id ?? '-'} | ${d.model ? [d.model, d.board, d.pid, d.bus].filter(Boolean).join(' ') : 'no device info'}`;
}

// detail: false gives one line per check and stays under 1000 characters, where the agent's browser tool cuts output
// off. true adds the individual numbers, the wanted values and what to do in each step to redo.
export function reportText(a, meta = {}, detail = false) {
  if (a.error) return clean(`${header(meta)}\n${a.error}`);
  const L = [`${header(meta)} | ${a.sec.toFixed(0)} s at ${a.hz.toFixed(0)} Hz | ${a.markers ? `${a.markers} of 13 steps` : 'no steps'}`];
  const want = s => detail ? ` (want ${s})` : '';
  for (const [name, s, btn] of [['LEFT', a.left, 'L3'], ['RIGHT', a.right, 'R3']]) {
    const { rest, landing, twitch, circle, click } = s.checks;
    L.push(`${name} STICK: ${s.verdict}`);
    L.push(`  rest: ${rest.v} | ${rest.rate.toFixed(2)} spikes per s, range ${rest.range}${detail ? ` (${rest.median ? 'median' : '90th percentile'} of ${rest.slices} slices)` : ''}${rest.at ? `, at (${f2(rest.at[0])}, ${f2(rest.at[1])})` : ''}${rest.position === 'CALIBRATE' ? ' LIKE THE LANDINGS' : ''}, ${rest.sec.toFixed(0)} s${want('0.3 per s or less, 3 counts or less, at 0.05 or less, 10 s or more')}`);
    L.push(`  landing: ${landing.v} | ${landing.land.length} of ${landing.pushes}${landing.worst === undefined ? '' : `, worst ${landing.worst.toFixed(3)}${detail || landing.v !== 'OK' ? `, mean (${f2(landing.mean[0])}, ${f2(landing.mean[1])})` : ''}, spread ${landing.spread.toFixed(3)}${landing.offset ? ', SAME SPOT' : ''}`}${want('0.05 or less')}`);
    if (detail && landing.land.length) L.push('    ' + landing.land.map(q => `${q.from}(${f2(q.x)},${f2(q.y)})`).join(' '));
    const dirs = Object.entries(twitch.dirs).sort((p, q) => q[1] - p[1]);
    L.push(`  edge twitch: ${twitch.v} | ${twitch.rate.toFixed(1)} spikes per s, ${twitch.sec.toFixed(0)} s${dirs.length ? `, ${detail ? 'by direction' : 'most at'} ${dirs.slice(0, detail ? 8 : 2).map(([d, c]) => `${d} ${c}`).join(' ')}` : ''}${want('0.5 per s or less')}`);
    if (circle.v === 'INSUFFICIENT') L.push(`  circle: ${circle.v} | ${circle.sectors} of 36 sectors`);
    else {
      const sh = circle.short, list = sh.slice(0, detail ? 36 : 3).map(q => `${q.deg}deg ${q.r.toFixed(2)}`).join(', ');
      L.push(`  circle: ${circle.v} | min ${circle.min.toFixed(2)}, max ${circle.max.toFixed(2)}, ${circle.square ? 'square-ish' : 'round'} ${circle.shape.toFixed(2)}${sh.length ? `, SHORT in ${sh.length}: ${list}${!detail && sh.length > 3 ? ' ...' : ''}` : ''}${want('0.95 or more everywhere')}`);
    }
    L.push(`  ${btn}: ${click.v} | ${click.real} presses, ${click.chatter} chatter${detail ? `, hold ms ${click.holds.map(h => h.toFixed(0)).join(' ')}` : ''}`);
  }
  const b = a.buttons;
  L.push(`BUTTONS: ${b.missing.length ? `NOT SEEN | ${detail || b.missing.length < 9 ? b.missing.join(' ') : `${b.missing.length} of 18`}` : 'OK | all 18 seen'}`);
  if (detail) L.push('    ' + Object.entries(b.count).map(([n, c]) => `${n} ${c}`).join(', '));
  for (const [name, t] of [['L2', a.l2], ['R2', a.r2]]) L.push(`${name}: ${t.v} | ${t.presses ? `presses ${t.peaks.slice(0, detail ? 99 : 8).join(' ')}${!detail && t.presses > 8 ? ' ...' : ''}${t.presses > 8 ? `, max ${t.max}` : ''}` : `no full press, max ${t.max}`}, at 0 for ${t.zeroSec.toFixed(1)} s${t.stuck ? ', STAYS ABOVE 5 (finger on it, redo F-release)' : ''}${want('one press of 250 or more and a clean 0')}`);
  const tp = a.touch;
  L.push(`TOUCHPAD: ${tp.v} | ${tp.touches} touches, 2-finger ${tp.two ? 'seen' : 'not seen'}${tp.x && (detail || tp.v !== 'OK') ? `, x ${tp.x.join('-')} of 0-1919, y ${tp.y.join('-')} of 0-942` : ''}`);
  if (a.redo.length) L.push('TO REDO: ' + (detail ? a.redo.map(id => `${id} (${stepById(id).todo})`).join('; ') : a.redo.join(' ')));
  return clean(L.join('\n'));
}

export function reportJson(a, meta = {}) {
  const { id, label, startedAt, device } = meta;
  const round = (k, v) => typeof v === 'number' ? Math.round(v * 1000) / 1000 : typeof v === 'string' ? clean(v) : v;
  return JSON.stringify({ session: id, label, startedAt, device, ...a }, round);
}
