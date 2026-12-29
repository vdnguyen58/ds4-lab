// A simulated user and controller that follow the on-screen prompts of the guided test. Runs in Node and in a browser.
// step() returns what currentStep() returns; faults uses the same names as simulate.js.
const ANGLE = { RIGHT: 0, 'UP-RIGHT': 1, UP: 2, 'UP-LEFT': 3, LEFT: 4, 'DOWN-LEFT': 5, DOWN: 6, 'DOWN-RIGHT': 7 };
const BUTTON = [[0x28, 0, 0], [0x48, 0, 0], [0x18, 0, 0], [0x88, 0, 0], [0, 0, 0], [2, 0, 0], [4, 0, 0], [6, 0, 0], [8, 1, 0], [8, 2, 0], [8, 0x10, 0], [8, 0x20, 0], [8, 0, 1], [8, 0, 2]];

export function robot(step, faults = {}, rand = Math.random, family = 'ds4') {
  const buttons = family === 'ds5' ? [...BUTTON, [8, 0, 4]] : BUTTON, low = family === 'ds5' ? 1060 : 920;
  let id = '', k = 0, flick = -1, angle = 0, dir = null; const home = { left: faults.left?.offset ?? [0, 0], right: faults.right?.offset ?? [0, 0] };
  const c = v => Math.max(0, Math.min(255, Math.round(v)));
  return () => {
    const st = step(); if (st.id !== id) { id = st.id; k = 0; flick = -1; angle = 0; } else k++;
    const b = [8, 0, 0, 0, 0], tp = [0, 0, 0], pos = {};
    for (const side of ['left', 'right']) { const j = faults[side]?.restJitter ?? 1; pos[side] = home[side].map(h => 128 + h + (rand() - 0.5) * 2 * j); }
    const push = (side, a, m) => {
      let X = 128 + Math.cos(a) * m * 127, Y = 128 - Math.sin(a) * m * 127; const f = faults[side] ?? {};
      if (f.twitch && rand() < f.twitch / 250) X += X > 128 ? -9 : 9;
      if (f.weak && Math.cos(a) > 0.9) { X = 128 + (X - 128) * 0.8; Y = 128 + (Y - 128) * 0.8; }
      pos[side] = [X, Y];
    };
    const [letter, side] = (id || '').split('-');
    if (letter === 'B') {
      if (flick < 0 && /flick/.test(st.prompt) && k > 100) { dir = ANGLE[st.prompt.split('flick ')[1]] * Math.PI / 4; flick = 0; }
      if (flick >= 0) {
        push(side, dir, Math.min(1, flick / 40)); flick++;
        if (flick === 90) { flick = -1; k = 0; const f = faults[side] ?? {}; home[side] = f.offset ?? (f.slop ? [Math.sign(Math.round(Math.cos(dir))) * f.slop, -Math.sign(Math.round(Math.sin(dir))) * f.slop] : [(rand() - 0.5) * 3, (rand() - 0.5) * 3]); }
      }
    } else if (letter === 'C') { angle += (/COUNTER/.test(st.prompt) ? 1 : -1) * 2 * Math.PI / 500; push(side, angle, 1); }
    else if (letter === 'D') { angle += (k % 1000 < 700 ? 1 : -1) * 2 * Math.PI / 750; push(side, angle, 1); }
    else if (letter === 'E') { const q = k % 100, bounce = faults[side]?.chatter && k % 300 < 100 && q >= 5 && q < 7; if (q > 2 && q < 40 && !bounce) b[1] = side === 'left' ? 0x40 : 0x80; }
    else if (id === 'F-buttons') { if (k % 30 >= 15) { const p = buttons[Math.floor(k / 30) % buttons.length]; b[0] = p[0]; b[1] = p[1]; b[2] = p[2]; } }
    else if (id === 'F-triggers') { const i = Math.floor(k / 100) % 2, q = k % 100; if (q > 10 && q < 60) { b[3 + i] = Math.min(255, (q - 10) * 12); b[1] = i ? 8 : 4; } else if (faults.l2Stuck && !i) b[3] = faults.l2Stuck; }
    else if (id === 'G') { const p = [[20, 20], [1900, 20], [1900, low], [20, low]][Math.floor(k / 60) % 4]; tp[0] = k % 240 < 200 ? 1 : k % 240 < 220 ? 3 : 0; tp[1] = p[0]; tp[2] = p[1]; }
    const m = [0, 1, 2].map(i => Math.sin(k * (i + 1.3)) * 4 + 20).concat([0, 8192, 0].map((g, i) => g + Math.sin(k * (i + 2.7)) * 30));
    if (id === 'H') { const at = ['forward', 'flat', 'wheel', 'left side', 'upside', 'front'].findIndex(w => st.prompt.includes(w)), q = Math.sin(k / 20); if (at >= 0 && at < 3) m[at] += q * 4000; if (at === 3) m[3] = q * 8192; if (at === 4) m[4] = -8192; if (at === 5) m[5] = q * 8192; }
    if (faults.gyroDead !== undefined) m[faults.gyroDead] = 0;
    if (faults.frozen) m.fill(faults.frozen);
    const plug = /Plug/.test(st.prompt), jack = id === 'K' && !faults.jack;
    if (st.ask && k % 40 > 20) { if (!plug) b[0] = (faults.no ?? []).some(w => st.prompt.includes(w)) ? 0x48 : 0x28; else if (faults.jack) b[0] = 0x28; }
    if (faults.l2Stuck && id !== 'F-triggers') b[3] = faults.l2Stuck;
    return { v: [...pos.left, ...pos.right].map(c), b, tp, m: m.map(Math.round), jack };
  };
}
