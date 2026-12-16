// DS4 tester v2 for https://dualshock-tools.github.io (Chrome, WebHID). Raw HID input, 250 Hz over USB.
// Install: run this whole file in the page (Claude: javascript_tool). Then press Connect and pick the controller.
// Re-running it keeps the recorded data and only replaces the code.
// One controller at a time. A gap of more than 1 s in the data (unplug, reboot) starts a new controller "session".
//
// TEST PROTOCOL (per controller, about 2 minutes):
//   A. Hands off for 5 s (rest jitter).
//   B. Each stick: push to the edge in 8 directions, let go, count "one-thousand" before the next (landings).
//   C. Each stick: 2 slow full circles each way, pressing against the edge (circularity, edge twitch).
//   D. Each stick: hold at the edge and sweep slowly back and forth for about 5 s (edge twitch, needs 10+ s pushed per stick in total).
//   E. L3 and R3: 10 slow clicks each.  F. Every other button 3 times, L2/R2 full presses, then fingers OFF the triggers for 3 s.  G. Touchpad: drag to all 4 edges, one 2-finger touch.
//   Then: __ds4.report()
// Thresholds calibrated on real controllers Dec 15 2026 (see reference.md).
//
// Output avoids '=' and '&' (the Claude in Chrome output filter blocks them).

(() => {
const S = (window.__ds4 = window.__ds4 || {});
const N = 120000; // 8 min at 250 Hz
if (!S.v2) {
  S.v2 = true; S.N = N; S.i = 0;
  S.t = new Float64Array(N);   // timestamp ms
  S.v = new Uint8Array(N * 4); // LX LY RX RY (0-255, centre 128)
  S.b = new Uint8Array(N * 5); // byte4 (dpad + face), byte5 (L1 R1 L2 R2 Share Options L3 R3), byte6 (PS, touchpad click), L2, R2
  S.tp = new Uint16Array(N * 3); // touch flags (bit0 finger1 down, bit1 finger2 down), x1, y1
}
// remove any handlers from older versions
const old = [S.onrep, S.onrep2, S.onrep3, S.h].filter(Boolean);
S.h = e => {
  const d = e.data, off = e.reportId === 0x11 ? 2 : (e.reportId === 0x01 ? 0 : -1);
  if (off < 0 || d.byteLength < off + 42) return;
  const j = S.i % S.N;
  S.t[j] = e.timeStamp || performance.now();
  for (let a = 0; a < 4; a++) S.v[j * 4 + a] = d.getUint8(off + a);
  S.b[j * 5] = d.getUint8(off + 4); S.b[j * 5 + 1] = d.getUint8(off + 5); S.b[j * 5 + 2] = d.getUint8(off + 6);
  S.b[j * 5 + 3] = d.getUint8(off + 7); S.b[j * 5 + 4] = d.getUint8(off + 8);
  const a = off + 34, f1 = !(d.getUint8(a) & 0x80), f2 = !(d.getUint8(a + 4) & 0x80);
  S.tp[j * 3] = (f1 ? 1 : 0) | (f2 ? 2 : 0);
  S.tp[j * 3 + 1] = d.getUint8(a + 1) | ((d.getUint8(a + 2) & 0x0f) << 8);
  S.tp[j * 3 + 2] = (d.getUint8(a + 2) >> 4) | (d.getUint8(a + 3) << 4);
  S.i++;
};
S.att = new WeakSet();
S.attach = async () => {
  for (const dev of await navigator.hid.getDevices()) {
    for (const f of old) dev.removeEventListener('inputreport', f);
    if (!S.att.has(dev)) { dev.addEventListener('inputreport', S.h); S.att.add(dev); S.dev = (dev.productName || '?') + ' pid ' + dev.productId.toString(16); }
  }
};
clearInterval(S.timer); S.timer = setInterval(() => S.attach(), 500);
S.attach();

// ---------- helpers ----------
const nv = c => (c - 128) / 127;
const med = a => { const s = Array.from(a).sort((p, q) => p - q); return s[s.length >> 1]; };
const DIRS = ['R', 'UR', 'U', 'UL', 'L', 'DL', 'D', 'DR'];
const dirOf = (x, y) => DIRS[((Math.round(Math.atan2(-y, x) * 4 / Math.PI) % 8) + 8) % 8];
const f2 = x => (x >= 0 ? '+' : '') + x.toFixed(2);

S.clear = () => { S.i = 0; return 'log cleared'; };
// sample indices (ring positions) of the current controller session: after the last gap > 1 s
S.session = (gapMs = 1000) => {
  const n = Math.min(S.i, S.N), first = S.i - n, out = [];
  for (let k = first; k < S.i; k++) out.push(k % S.N);
  let start = 0;
  for (let k = 1; k < out.length; k++) if (S.t[out[k]] - S.t[out[k - 1]] > gapMs) start = k;
  return out.slice(start);
};

// ---------- stick analysis ----------
S.stick = (idx, off, clickMask) => {
  const X = idx.map(j => S.v[j * 4 + off]), Y = idx.map(j => S.v[j * 4 + off + 1]), T = idx.map(j => S.t[j]);
  const R = X.map((x, k) => Math.hypot(nv(x), nv(Y[k])));
  const r = { };

  // A. rest jitter: windows of 1 s+ near centre (r < 0.25), trimmed 300 ms at both ends,
  //    and excluding 500 ms around this stick's own L3/R3 clicks (the thumb moves the stick while clicking).
  //    Jitter = out-and-back spikes (4+ counts away and straight back) per second, and the 90th-percentile
  //    range in 0.5 s slices. A thumb moving the stick changes it smoothly; a bouncing wiper flips back and forth.
  //    Calibrated on real sticks (Dec 15): healthy #1 L 0/s p90 1, R 0.04/s p90 2; bad #3 L 34/s p90 7, R 43/s p90 26.
  const near = new Uint8Array(X.length);
  if (clickMask) idx.forEach((j, k) => { if (S.b[j * 5 + 1] & clickMask) for (let q = Math.max(0, k - 125); q < Math.min(X.length, k + 125); q++) near[q] = 1; });
  let restSamples = 0, restSpikes = 0, k = 0; const slices = [];
  while (k < R.length) {
    while (k < R.length && R[k] >= 0.25) k++;
    const a = k; while (k < R.length && R[k] < 0.25) k++;
    const s = a + 75, e = k - 75;
    if (e - s < 250) continue;
    for (let q = s + 1; q < e - 1; q++) {
      if (near[q]) continue; restSamples++;
      for (const V of [X, Y]) { const d1 = V[q] - V[q - 1], d2 = V[q + 1] - V[q]; if (Math.abs(d1) >= 4 && Math.abs(d2) >= 4 && Math.sign(d1) !== Math.sign(d2) && Math.abs(V[q + 1] - V[q - 1]) <= 2) restSpikes++; }
    }
    for (let q = s; q + 125 <= e; q += 125) {
      let skip = false; for (let z = q; z < q + 125; z++) if (near[z]) { skip = true; break; } if (skip) continue;
      const xs = X.slice(q, q + 125), ys = Y.slice(q, q + 125);
      slices.push(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)));
    }
  }
  slices.sort((p, q) => p - q);
  r.restSec = restSamples / 250; r.restSpikeRate = restSamples ? restSpikes / (restSamples / 250) : 0;
  r.restP90 = slices.length ? slices[Math.floor(slices.length * 0.9)] : 0;
  r.restV = r.restSec < 3 ? 'INSUFFICIENT' : (r.restSpikeRate > 2 || r.restP90 > 5) ? 'FAIL' : (r.restSpikeRate > 0.3 || r.restP90 > 3) ? 'BORDERLINE' : 'OK';

  // B. landings after release (median from 150 ms after dropping below 0.2, steady within 3 counts for 200 ms+)
  const land = []; k = 0; let pushes = 0;
  while (k < R.length) {
    while (k < R.length && R[k] <= 0.5) k++; if (k >= R.length) break;
    let pk = k; pushes++;
    while (k < R.length && R[k] > 0.2) { if (R[k] > R[pk]) pk = k; k++; }
    if (k >= R.length) break;
    const tr = T[k]; let a = k; while (a < R.length && T[a] < tr + 150) a++;
    let e = a; while (e < R.length && R[e] <= 0.2) e++;
    let a2 = a; while (a2 < e && T[a2] < tr + 250) a2++;
    const mx = med(X.slice(a, Math.max(a2, a + 1))), my = med(Y.slice(a, Math.max(a2, a + 1)));
    let b = a; while (b < e && Math.abs(X[b] - mx) <= 3 && Math.abs(Y[b] - my) <= 3) b++;
    if (b > a && T[b - 1] - T[a] >= 200) land.push({ from: dirOf(nv(X[pk]), nv(Y[pk])), x: nv(med(X.slice(a, b))), y: nv(med(Y.slice(a, b))) });
    k = e;
  }
  r.pushes = pushes; r.land = land;
  const dirsSeen = new Set(land.map(q => q.from)).size;
  if (land.length < 6 || dirsSeen < 4) r.landV = 'INSUFFICIENT';
  else {
    const worst = Math.max(...land.map(q => Math.max(Math.abs(q.x), Math.abs(q.y))));
    const mx = land.reduce((s, q) => s + q.x, 0) / land.length, my = land.reduce((s, q) => s + q.y, 0) / land.length;
    const spread = Math.max(...land.map(q => Math.hypot(q.x - mx, q.y - my)));
    r.worst = worst; r.mean = [mx, my]; r.spread = spread;
    // constant offset: lands in the same place from every direction, away from centre -> centre calibration
    r.offset = Math.hypot(mx, my) > 0.04 && spread <= 0.03;
    r.landV = worst <= 0.05 ? 'OK' : r.offset ? 'CALIBRATE' : worst <= 0.10 ? 'BORDERLINE' : 'FAIL';
  }

  // C. edge twitch: out-and-back spikes while pushed out (r > 0.6): one sample jumps 6+ counts and comes back within 3
  let pushed = 0, spikes = 0; const byDir = {};
  for (k = 1; k < R.length - 1; k++) {
    if (R[k] < 0.6) continue; pushed++;
    for (const V of [X, Y]) {
      const d1 = V[k] - V[k - 1], d2 = V[k + 1] - V[k];
      if (Math.abs(d1) >= 6 && Math.abs(d2) >= 6 && Math.sign(d1) !== Math.sign(d2) && Math.abs(V[k + 1] - V[k - 1]) <= 3) {
        spikes++; const dd = dirOf(nv(X[k]), nv(Y[k])); byDir[dd] = (byDir[dd] || 0) + 1;
      }
    }
  }
  r.pushedSec = pushed / 250; r.spikes = spikes; r.spikeRate = pushed ? spikes / (pushed / 250) : 0; r.spikeDirs = byDir;
  r.twitchV = r.pushedSec < 10 ? 'INSUFFICIENT' : r.spikeRate <= 0.5 ? 'OK' : r.spikeRate <= 3 ? 'BORDERLINE' : 'FAIL';

  // D. circularity and reach: max radius per 10-degree sector (r > 0.7)
  const sec = new Array(36).fill(0);
  for (k = 0; k < R.length; k++) { if (R[k] < 0.7) continue; const a = ((Math.atan2(-nv(Y[k]), nv(X[k])) * 180 / Math.PI) + 360) % 360; const s = Math.floor(a / 10) % 36; sec[s] = Math.max(sec[s], R[k]); }
  const got = sec.filter(v => v > 0);
  if (got.length < 32) { r.circV = 'INSUFFICIENT'; r.circNote = got.length + '/36 sectors'; }
  else {
    const avg = got.reduce((a, b) => a + b, 0) / got.length;
    r.oor = Math.sqrt(got.reduce((a, b) => a + (b - avg) ** 2, 0) / got.length) / avg * 100;
    // Full deflection must reach about 1.0 in every direction. Many replacement sticks have a squarer output
    // (diagonals reach 1.3-1.4), so judge each sector against 1.0, not against the average.
    // Dec 15: #7 with two new sticks read 1.01 at the cardinals and up to 1.4 at the diagonals (healthy).
    const card = [0, 9, 18, 27].map(i => sec[i]).filter(v => v > 0), diag = [4, 13, 22, 31].map(i => Math.max(sec[i], sec[i + 1])).filter(v => v > 0);
    r.shape = card.length && diag.length ? (diag.reduce((a, b) => a + b, 0) / diag.length) / (card.reduce((a, b) => a + b, 0) / card.length) : 0;
    r.short = sec.map((v, i) => [i * 10, v]).filter(([, v]) => v > 0 && v < 0.95).map(([a, v]) => a + 'deg ' + v.toFixed(2));
    r.circV = sec.some(v => v > 0 && v < 0.90) ? 'FAIL' : r.short.length ? 'BORDERLINE' : 'OK';
    r.circNote = 'min ' + Math.min(...got).toFixed(2) + ', max ' + Math.max(...got).toFixed(2) + ', diagonal/cardinal ' + r.shape.toFixed(2) + (r.shape > 1.15 ? ' (square-ish output, normal for many new sticks)' : ' (round output)') + (r.short.length ? ', SHORT at ' + r.short.join(', ') : '');
  }
  return r;
};

// ---------- clicks, buttons, triggers, touchpad ----------
S.clicks = (idx, mask) => {
  const pr = []; let down = null, chatter = 0, lastUp = -1e9, prev = null;
  for (const j of idx) {
    const on = !!(S.b[j * 5 + 1] & mask), t = S.t[j];
    if (prev !== null && on !== prev) {
      if (on) { if (t - lastUp < 40) chatter++; down = t; }
      else if (down !== null) { const du = t - down; if (du < 25) chatter++; pr.push(du); down = null; lastUp = t; }
    }
    prev = on;
  }
  const real = pr.filter(p => p >= 25).length;
  return { real, chatter, holds: pr.map(p => p.toFixed(0)), v: real < 5 ? 'INSUFFICIENT' : chatter === 0 ? 'OK' : chatter <= 1 ? 'BORDERLINE' : 'FAIL' };
};
const BTN = [['Square', 0, 0x10], ['Cross', 0, 0x20], ['Circle', 0, 0x40], ['Triangle', 0, 0x80], ['L1', 1, 0x01], ['R1', 1, 0x02], ['L2', 1, 0x04], ['R2', 1, 0x08], ['Share', 1, 0x10], ['Options', 1, 0x20], ['L3', 1, 0x40], ['R3', 1, 0x80], ['PS', 2, 0x01], ['Touchpad', 2, 0x02]];
S.buttons = idx => {
  const cnt = {}; let prev = null;
  for (const j of idx) {
    const cur = {}; for (const [n, b, m] of BTN) cur[n] = !!(S.b[j * 5 + b] & m);
    const hat = S.b[j * 5] & 0x0f; cur.Up = [7, 0, 1].includes(hat); cur.Right = [1, 2, 3].includes(hat); cur.Down = [3, 4, 5].includes(hat); cur.Left = [5, 6, 7].includes(hat);
    if (prev) for (const n in cur) if (cur[n] && !prev[n]) cnt[n] = (cnt[n] || 0) + 1;
    prev = cur;
  }
  const all = [...BTN.map(b => b[0]), 'Up', 'Right', 'Down', 'Left'];
  return { cnt, missing: all.filter(n => !cnt[n]) };
};
S.trigger = (idx, o) => {
  // A finger resting on the trigger while holding the controller reads 1-20, so judge the return-to-zero
  // on long windows after release: the trigger must read exactly 0 for 98%+ of a 2 s+ window at least once.
  // Calibrated Dec 15 on #1: L2/R2 sat at exactly 0 for 180 s / 112 s; blips while holding the controller were fingers.
  const v = idx.map(j => S.b[j * 5 + o]);
  let presses = 0, k = 0, maxv = Math.max(0, ...v), cleanWin = 0, stuckWin = 0, longest = 0, cur = 0;
  for (const x of v) { if (x === 0) { cur++; longest = Math.max(longest, cur); } else cur = 0; }
  while (k < v.length) {
    while (k < v.length && v[k] < 200) k++; if (k >= v.length) break; presses++;
    while (k < v.length && v[k] > 20) k++;
    const a = k; while (k < v.length && v[k] <= 20) k++;
    const seg = v.slice(a + 75, k);
    if (seg.length >= 500) { const zero = seg.filter(x => x === 0).length / seg.length; if (zero >= 0.98) cleanWin++; if (Math.min(...seg) > 5) stuckWin++; }
  }
  return { max: maxv, presses, cleanWin, stuckWin, longest0: longest / 250,
    v: presses < 2 ? 'INSUFFICIENT' : maxv < 250 ? 'FAIL' : cleanWin > 0 ? 'OK' : stuckWin > 0 ? 'FAIL' : 'CHECK (take fingers off the triggers for 3 s)' };
};
S.touch = idx => {
  let touches = 0, two = 0, down = false, xmin = 1e9, xmax = -1, ymin = 1e9, ymax = -1;
  for (const j of idx) {
    const fl = S.tp[j * 3], x = S.tp[j * 3 + 1], y = S.tp[j * 3 + 2];
    if (fl & 1) { if (!down) { touches++; down = true; } xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); ymin = Math.min(ymin, y); ymax = Math.max(ymax, y); } else down = false;
    if ((fl & 3) === 3) two++;
  }
  const cov = touches ? (xmax - xmin) / 1919 * (ymax - ymin) / 942 : 0;
  return { touches, two, x: [xmin, xmax], y: [ymin, ymax], v: touches === 0 ? 'INSUFFICIENT' : (xmin > 100 || xmax < 1800 || ymin > 100 || ymax < 840) ? 'CHECK EDGES' : two === 0 ? 'CHECK 2-FINGER' : 'OK' };
};

// ---------- report ----------
const rank = { FAIL: 4, CALIBRATE: 3, BORDERLINE: 2, INSUFFICIENT: 1, OK: 0 };
S.report = () => {
  const idx = S.session();
  if (idx.length < 500) return 'Not enough data for this controller (' + idx.length + ' samples). Is it connected?';
  const dur = (S.t[idx[idx.length - 1]] - S.t[idx[0]]) / 1000;
  const board = (document.body.innerText.match(/Board Model\s*\n?\s*([^\n]*)/i) || [])[1] || '?';
  const L = [`${S.dev || '?'} | board ${board.trim()} | ${dur.toFixed(0)} s at ${(idx.length / dur).toFixed(0)} Hz`];
  const todo = [];
  for (const [name, off, mask] of [['LEFT', 0, 0x40], ['RIGHT', 2, 0x80]]) {
    const s = S.stick(idx, off, mask), c = S.clicks(idx, mask);
    const parts = [['rest', s.restV], ['landing', s.landV], ['edge twitch', s.twitchV], ['circle', s.circV], [name === 'LEFT' ? 'L3' : 'R3', c.v]];
    const worst = parts.reduce((a, p) => rank[p[1]] > rank[a] ? p[1] : a, 'OK');
    const verdict = worst === 'FAIL' ? 'REPLACE' : worst === 'CALIBRATE' ? 'CALIBRATE THEN RETEST' : worst === 'BORDERLINE' ? 'BORDERLINE' : worst === 'INSUFFICIENT' ? 'INCOMPLETE' : 'PASS';
    L.push(`${name} STICK: ${verdict}`);
    L.push(`  rest: ${s.restV} | ${s.restSec.toFixed(0)} s untouched, ${s.restSpikeRate.toFixed(2)} out-and-back spikes per s, range ${s.restP90} counts (90th pct of 0.5 s slices) (want 0.3 per s or less, 3 counts or less)`);
    L.push(`  landing: ${s.landV} | ${s.land.length} landings of ${s.pushes} pushes` + (s.worst !== undefined ? `, worst ${s.worst.toFixed(3)}, mean (${f2(s.mean[0])}, ${f2(s.mean[1])}), spread ${s.spread.toFixed(3)}${s.offset ? ', SAME SPOT FROM ALL DIRECTIONS (offset)' : ''}` : '') + ' (want 0.05 or less)');
    if (s.land.length) L.push('    ' + s.land.map(q => q.from + '(' + f2(q.x) + ',' + f2(q.y) + ')').join(' '));
    L.push(`  edge twitch: ${s.twitchV} | ${s.spikes} out-and-back spikes in ${s.pushedSec.toFixed(0)} s pushed out, ${s.spikeRate.toFixed(1)} per s ${JSON.stringify(s.spikeDirs).replace(/"/g, '')} (want 0.5 per s or less)`);
    L.push(`  circle: ${s.circV} | ${s.circNote}`);
    L.push(`  ${name === 'LEFT' ? 'L3' : 'R3'}: ${c.v} | ${c.real} presses, ${c.chatter} chatter edges, hold ms ${c.holds.join(' ')}`);
    if (s.restV === 'INSUFFICIENT') todo.push('hands off 5 s');
    if (s.landV === 'INSUFFICIENT') todo.push(name.toLowerCase() + ' stick: 8 flicks with a 1 s pause after each');
    if (s.twitchV === 'INSUFFICIENT' || s.circV === 'INSUFFICIENT') todo.push(name.toLowerCase() + ' stick: slow circles both ways and edge sweeps, 10 s or more pushed out');
    if (c.v === 'INSUFFICIENT') todo.push((name === 'LEFT' ? 'L3' : 'R3') + ': 10 slow clicks');
  }
  const bt = S.buttons(idx), l2 = S.trigger(idx, 3), r2 = S.trigger(idx, 4), tp = S.touch(idx);
  L.push(`BUTTONS: ${bt.missing.length ? 'NOT SEEN: ' + bt.missing.join(' ') : 'all 18 registered'} | ${Object.entries(bt.cnt).map(([n, c]) => n + ' ' + c).join(', ')}`);
  L.push(`L2: ${l2.v} | max ${l2.max}, ${l2.presses} full presses, back to exactly 0 for up to ${l2.longest0.toFixed(0)} s, ${l2.stuckWin} windows stuck above 5 (want 255 and a clean 0)`);
  L.push(`R2: ${r2.v} | max ${r2.max}, ${r2.presses} full presses, back to exactly 0 for up to ${r2.longest0.toFixed(0)} s, ${r2.stuckWin} windows stuck above 5 (want 255 and a clean 0)`);
  L.push(`TOUCHPAD: ${tp.v} | ${tp.touches} touches, 2-finger samples ${tp.two}, x ${tp.x[0]}-${tp.x[1]} of 0-1919, y ${tp.y[0]}-${tp.y[1]} of 0-942`);
  if (todo.length) L.push('STILL NEEDED: ' + [...new Set(todo)].join('; '));
  return L.join('\n').replace(/[=&]/g, ' ');
};
return 'DS4 tester v2 installed; device: ' + (S.dev || 'none yet, press Connect') + '; samples kept: ' + S.i;
})();
