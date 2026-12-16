// Raw samples of a session as text. Pure, no DOM.
import { markerName } from './steps.js';

const COLUMNS = ['t_ms', 'lx', 'ly', 'rx', 'ry', 'b4', 'b5', 'b6', 'l2', 'r2', 'touch', 'x1', 'y1', 'step'];

function rows(rec) {
  const out = new Array(rec.n), t0 = rec.n ? rec.t[0] : 0;
  for (let j = 0; j < rec.n; j++) out[j] = [Math.round((rec.t[j] - t0) * 100) / 100, ...rec.v.subarray(j * 4, j * 4 + 4), ...rec.b.subarray(j * 5, j * 5 + 5), ...rec.tp.subarray(j * 3, j * 3 + 3), markerName(rec.step[j])];
  return out;
}

export function exportText(meta, rec, format = 'csv') {
  if (format === 'csv') return [COLUMNS.join(','), ...rows(rec).map(r => r.join(','))].join('\n');
  if (format === 'json') return JSON.stringify({ ...meta, label: meta.label.replace(/[=&?]/g, ' '), skipped: rec.skipped.map(markerName), columns: COLUMNS, samples: rows(rec) });
  throw new Error('Format must be csv or json');
}
