// The battery rundown: first the logic on simulated battery readings, then the bench with two pretend controllers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Run, newRun, refusal, runtime, valid, problemsOf, compare, baselineOf, durations, rundownText, rundownExport, checkSettings, checkAh, prompt, DEFAULTS, LIMITS } from '../js/rundown.js';
import { Bench } from '../js/bench.js';
import { unitKey } from '../js/ds4.js';
import { fakeDs4 } from './fake-ds4.js';

const MIN = 60000, H = 60 * MIN, T0 = Date.UTC(2026, 11, 30, 8), LOAD = { motors: 128, color: 'white' };
const near = (a, b, by = 6000) => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`);

// One reading per second. levels: how long each level lasts, from 10 downwards.
function drain(run, t, minutes, { until = 0, shake = 0.2, send = true } = {}) {
  const each = minutes * MIN / 11;
  for (let level = 10; level >= until; level--) for (const end = t + each; t < end; t += 1000) { run.feed(t, { level, cable: false }, 'Bluetooth', shake); if (send) run.sent(t); }
  return t;
}
const direct = (minutes, options = {}, more = {}) => { const rec = newRun({ model: 'V2', board: 'JDM-055', key: 'k', label: '#1', load: LOAD, ...more }, T0), run = new Run(rec), t = drain(run, T0, minutes, options); run.lost(t + 1000); rec.id = 1; return { rec, run, t }; };

test('a whole run: every phase has its time, and the report says it all', () => {
  const rec = newRun({ model: 'V1', board: 'JDM-001', key: 'k', label: '#7 a=b&c?', load: LOAD, charge: true }, T0), seen = [], run = new Run(rec, () => seen.push(rec.phase));
  let t = T0; const usb = (level, ms) => { for (const end = t + ms; t < end; t += 1000) run.feed(t, { level, cable: true }, 'USB'); };
  usb(6, H); usb(10, H); assert.equal(rec.phase, 'charge'); assert.match(prompt(rec, true), /Charging/); usb(11, 5 * MIN);
  assert.equal(rec.phase, 'full'); near(rec.times.full, T0 + 2 * H); assert.equal(prompt(rec, false), 'Full: unplug and press PS');
  t += 2 * MIN; const start = t; t = drain(run, t, 240); run.lost(t + 4000);
  assert.equal(rec.phase, 'empty'); near(runtime(rec), 4 * H, 15000); assert.equal(rec.times.bluetooth, start); assert.deepEqual(rec.steps.map(s => s.level), [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  near(rec.steps[0].t - start, 240 * MIN / 11, 1500);
  assert.ok(rec.log.filter(r => r.phase === 'run').length >= 240); assert.ok(rec.log.every((r, i, a) => !i || a[i - 1].phase !== r.phase || r.t - a[i - 1].t <= MIN + 1000));
  t += 10 * MIN; usb(0, H); usb(11, MIN); assert.equal(rec.phase, 'done'); assert.match(prompt(rec, true), /enter the Ah/); rec.ah = checkAh('0,95'); rec.id = 7;
  assert.deepEqual(seen, ['full', 'run', 'empty', 'recharge', 'done']); assert.ok(valid(rec), problemsOf(rec).join());
  assert.deepEqual(Object.keys(rec.times), ['chargeStart', 'full', 'bluetooth', 'empty', 'rechargeStart', 'refilled']);
  assert.deepEqual(Object.keys(durations(rec)), ['charge', 'full to start', 'rundown', 'until plugged in', 'recharge', 'end to end']); near(durations(rec)['end to end'], 7 * H + 17 * MIN, 30000);
  const text = rundownText(rec, { V1: { ms: 5 * H, load: LOAD, label: 'new', ah: 1 } });
  assert.match(text, /^BATTERY RUNDOWN: 4 h 0 min to shutoff, steps at 90% 0:22, 80% 0:44, .*, load: motors 128, light bar on \(white\)$/m);
  assert.match(text, /^vs baseline: 80% \| OK \| baseline V1 5 h 0 min \(new\)$/m); assert.match(text, /^CAPACITY: 0.95 Ah charged, 95% of the baseline$/m);
  assert.match(text, /^DURATIONS: charge 2 h 0 min, .*recharge 1 h 0 min, end to end 7 h 1\d min$/m); assert.match(text, /^TIMES: charge start 20.*full again 20/m); assert.ok(text.length < 1000, text.length);
  for (const s of [text, rundownExport(rec, 'csv'), rundownExport(rec, 'json')]) assert.doesNotMatch(s, /[=&?]/);
  const json = JSON.parse(rundownExport(rec, 'json')); assert.equal(json.valid, true); near(json.minutes, 240, 1); assert.equal(json.key, undefined); assert.ok(json.log.length > 300);
  const csv = rundownExport(rec, 'csv').split('\n'); assert.equal(csv[0], 'time,minutes,event,phase,level,cable,shake_g'); assert.ok(csv.every(l => l.split(',').length === 7)); assert.match(csv[1], /^2026-12-30T08:00:00.000Z,0.00,/); assert.equal(csv.filter(l => l.includes(',step,')).length, 10);
});

test('the verdict against the baseline of the same model, with limits that can be changed', () => {
  const base = direct(200).rec, baselines = { V2: baselineOf(base) }, full = runtime(base);
  const at = (p, limits) => { const { rec } = direct(200); rec.times.empty = rec.times.bluetooth + full * p; return compare(rec, baselines, limits).verdict; };
  assert.deepEqual([1, 0.8, 0.79, 0.6, 0.59].map(p => at(p)), ['OK', 'OK', 'WORN', 'WORN', 'REPLACE']);
  assert.equal(at(0.79, { ok: 75, worn: 50 }), 'OK'); assert.equal(at(0.59, { ok: 75, worn: 50 }), 'WORN');
  assert.match(compare(direct(200, {}, { model: 'V1' }).rec, baselines).why, /no baseline for V1/);
  assert.match(compare(direct(200, {}, { load: { motors: 255, color: 'white' } }).rec, baselines).why, /another load/);
  assert.throws(() => checkSettings({ ok: 60, worn: 60 })); assert.throws(() => checkSettings({ ok: NaN, worn: 60 })); assert.deepEqual(checkSettings(DEFAULTS), DEFAULTS);
  for (const x of ['', '0', 950, 'abc', -1, null]) assert.throws(() => checkAh(x), /Ah/);
});

test('it refuses to start by USB, with the cable in, or when not full', () => {
  assert.match(refusal({ bus: 'USB', level: 11, cable: true }), /It is full, but/); assert.match(refusal({ bus: 'USB', level: 5, cable: true }), /connected by USB/); assert.match(refusal({ bus: 'Bluetooth', level: 10, cable: true }), /cable is plugged in/);
  assert.match(refusal({ bus: 'Bluetooth', level: 9, cable: false }), /about 90%.*has to see it full first/); for (const level of [9, 8, 5]) assert.equal(refusal({ bus: 'Bluetooth', level, cable: false }, false, true), ''); assert.match(refusal({ bus: 'Bluetooth', level: null }), /No battery level/);
  assert.equal(refusal({ bus: 'Bluetooth', level: 10, cable: false }), '');
  assert.equal(refusal({ bus: 'USB', level: 3, cable: true }, true), ''); assert.match(refusal({ bus: 'Bluetooth', level: 10, cable: false }, true), /not plugged in/);
});

test('a gap over 5 s makes the run invalid; 5 s does not', () => {
  for (const [gap, ok] of [[5000, true], [5001, false]]) {
    const rec = newRun({ model: 'V2', board: '', key: 'k', load: LOAD }, T0), run = new Run(rec); let t = drain(run, T0, 60, { until: 6 }) - 1000 + gap;
    for (let k = 0; k < 7200; k++, t += 1000) { run.feed(t, { level: Math.max(0, 5 - Math.floor(k / 1000)), cable: false }, 'Bluetooth', 0.2); run.sent(t); }
    run.lost(t); assert.equal(valid(rec), ok); if (ok) continue;
    assert.match(rundownText(rec, {}), /RESULT: INVALID \| 1 gap over 5 s, longest 5 s/); assert.match(rundownText(rec, {}), /vs baseline: not compared/); assert.throws(() => baselineOf(rec), /invalid/);
  }
});

test('what else makes a run invalid', () => {
  const why = f => { const rec = newRun({ model: 'V2', board: '', key: 'k', load: LOAD }, T0), run = new Run(rec); f(run, drain(run, T0, 60, { until: 5 }), rec); assert.equal(valid(rec), false); return problemsOf(rec).join('; '); };
  assert.match(why((run, t) => { for (let k = 0; k < 5; k++) run.feed(t + k * 1000, { level: 5, cable: true }, 'Bluetooth'); }), /cable was plugged in/);
  assert.match(why((run, t) => run.stop(t)), /stopped before/);
  assert.match(why((run, t) => run.lost(t + LIMITS.end + 2000)), /1 gap/); // the end itself was not seen
  assert.match(why((run, t) => { run.lost(t); run.slept(t + 5000); }), /went to sleep/);
  assert.match(problemsOf(direct(60, { shake: 0.003 }).rec).join(), /felt no vibration/); assert.match(problemsOf(direct(60, { send: false }).rec).join(), /load was not being sent/);
  const lost = direct(60, { until: 6 }).rec; assert.ok(valid(lost)); assert.match(rundownText(lost, {}), /NOTE: the last level was still 60%/);
});

test('a lost connection goes on as a gap, an empty battery that wakes up for a moment does not', () => {
  const a = direct(60, { until: 6 }); let t = a.t + 20000; for (let k = 0; k < 10; k++, t += 1000) a.run.feed(t, { level: 6, cable: false }, 'Bluetooth'); assert.equal(a.rec.phase, 'run'); assert.equal(a.rec.gaps.length, 1);
  const b = direct(60); t = b.t + 20000; for (let k = 0; k < 10; k++, t += 1000) b.run.feed(t, { level: 1, cable: false }, 'Bluetooth'); assert.equal(b.rec.phase, 'empty'); assert.ok(valid(b.rec));
});

test('a level that flickers is one step, at the moment it first stayed', () => {
  const rec = newRun({ model: 'V2', board: '', key: 'k', load: LOAD }, T0), run = new Run(rec); let t = T0; const feed = (level, n) => { for (let k = 0; k < n; k++, t += 1000) run.feed(t, { level, cable: false }, 'Bluetooth'); };
  feed(10, 60); feed(9, 3); feed(10, 5); const real = t; feed(9, 60); feed(10, 5); feed(9, 60); assert.deepEqual(rec.steps, [{ t: real, level: 9 }]);
});

// ---------- the bench ----------
function world() {
  const hooks = {}, devices = [], w = { t: T0, saved: new Map(), settings: new Map(), problems: [] };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { hid: { addEventListener: (n, f) => { hooks[n] = f; }, removeEventListener: n => { delete hooks[n]; }, getDevices: async () => [...devices], requestDevice: async () => [] } } });
  globalThis.document = { visibilityState: 'visible' };
  let ids = 0; w.store = { putRundown: async r => { r.id ??= ++ids; w.saved.set(r.id, structuredClone(r)); return r.id; }, rundowns: async () => [...w.saved.values()].map(r => structuredClone(r)), deleteRundown: async id => w.saved.delete(id), setting: async k => w.settings.get(k), putSetting: async (k, v) => { w.settings.set(k, structuredClone(v)); } };
  const settle = () => new Promise(ok => setTimeout(ok, 5));
  // The bench's own timer is stopped: the simulated clock calls tick() instead.
  w.bench = async (options = {}) => { const b = new Bench({ idles: false, ...options, store: w.store, now: () => w.t, onProblem: p => w.problems.push(p) }); w.reloads = await b.load(); await b.enter(); clearInterval(b.timer); w.now = b; return b; };
  w.reload = () => { for (const p of w.now.pads.values()) p.d.removeEventListener('inputreport', p.listener); for (const k in hooks) delete hooks[k]; w.now = null; };
  w.plug = async d => { devices.push(d); hooks.connect?.({ device: d }); await settle(); d.emit(); return d; };
  w.pull = async d => { devices.splice(devices.indexOf(d), 1); hooks.disconnect?.({ device: d }); await settle(); };
  // Steps of 1 s; the sends need a turn of the event loop now and then.
  w.go = async (seconds, each = () => {}) => { for (let k = 0; k < seconds; k++) { w.t += 1000; each(k); for (const d of devices) d.emit(); w.now?.tick(); if (k % 2 === 0) await Promise.resolve().then(() => {}).then(() => {}); } await settle(); };
  return w;
}

test('two controllers at once, hands-off, each with its own log', async () => {
  const w = world(), bench = await w.bench();
  const u1 = await w.plug(fakeDs4({ v1: true, unit: 1 })), u2 = await w.plug(fakeDs4({ unit: 2 })); u1.level = u2.level = 8; await w.go(2);
  await assert.rejects(bench.start(undefined, { charge: true }), /More than one controller/); await assert.rejects(bench.start(1), /connected by USB/);
  const one = await bench.start(1, { charge: true, label: '#A' }), two = await bench.start(2, { charge: true, label: '#B' }); await assert.rejects(bench.start(1, { charge: true }), /already has a rundown/);
  await w.go(600); u1.level = 11; await w.go(10); assert.deepEqual([one.phase, two.phase], ['full', 'charge']); u2.level = 11; await w.go(10); assert.equal(two.phase, 'full');
  assert.equal(u1.reports.length + u2.reports.length, 0); // nothing is sent while charging
  // Unplugged, and back over Bluetooth in the other order: matched by unit, not by order.
  await w.pull(u1); await w.pull(u2); await w.go(30);
  const b2 = await w.plug(fakeDs4({ bluetooth: true, unit: 2 })), b1 = await w.plug(fakeDs4({ bluetooth: true, v1: true, unit: 1 })); const began = w.t;
  await w.go(1); assert.deepEqual([one.phase, two.phase], ['run', 'run']); assert.deepEqual(one.notes, []);
  await w.go(5500, k => { b1.level = 10 - Math.floor(k / 501); b2.level = 10 - Math.floor(k / 1001); });
  const sends = b1.reports.length; assert.ok(sends > 5500 / 4 && b1.reports.every(r => r[0] === 0x11 && r[6] === 128 && r[7] === 128 && r[8] === 255), `${sends} sends`);
  await w.pull(b1); assert.equal(one.phase, 'empty'); assert.equal(two.phase, 'run'); near(runtime(one), w.t - began); assert.equal(one.steps.length, 10); assert.ok(valid(one), problemsOf(one).join());
  await w.go(5400, k => { b2.level = Math.max(0, 5 - Math.floor(k / 900)); }); await w.pull(b2); assert.equal(two.phase, 'empty'); assert.ok(valid(two), problemsOf(two).join()); assert.ok(two.log.some(r => r.shake > 0.1));
  // Recharge: the first by USB, the second on a charger and connected by Bluetooth. Nothing is sent there either.
  const c1 = await w.plug(fakeDs4({ v1: true, unit: 1 })), c2 = await w.plug(fakeDs4({ bluetooth: true, unit: 2 })); c1.level = 1; c2.level = 1; c2.cable = true; await w.go(600); assert.deepEqual([one.phase, two.phase], ['recharge', 'recharge']);
  c1.level = c2.level = 11; await w.go(10); assert.deepEqual([one.phase, two.phase], ['done', 'done']); assert.equal(c1.reports.length + c2.reports.length, 0);
  await assert.rejects(bench.setAh(one.id, 950), /Ah/); await bench.setAh(one.id, '0.9'); await bench.setBaseline(one.id); await bench.setBaseline(two.id); assert.deepEqual(Object.keys(w.settings.get('baselines')), ['V1', 'V2']);
  await bench.saving; assert.equal(w.saved.get(one.id).ah, 0.9); assert.equal(w.saved.get(two.id).phase, 'done'); assert.deepEqual(w.problems, []); bench.leave();
});

test('start by hand over Bluetooth, stop switches the load off', async () => {
  const w = world(), bench = await w.bench(); const d = await w.plug(fakeDs4({ bluetooth: true })); await w.go(2);
  d.level = 7; await w.go(1); await assert.rejects(bench.start(), /about 70%.*has to see it full first/); d.level = 10; d.cable = true; await w.go(1); await assert.rejects(bench.start(), /cable is plugged in/); d.cable = false; await w.go(1); assert.equal(d.reports.length, 0);
  await assert.rejects(bench.set({ motors: 300 }), /motor strength/); await bench.set({ motors: 200, color: 'blue' }); const rec = await bench.start(); await w.go(20); assert.equal(d.reports.at(-1)[6], 200); assert.equal(rec.phase, 'run');
  assert.throws(() => bench.leave(), /still going/); await bench.stop(); assert.deepEqual(d.reports.at(-1).slice(1, 11), [0xc4, 0, 3, 0, 0, 0, 0, 0, 0, 64]); const n = d.reports.length; await w.go(20); assert.equal(d.reports.length, n); assert.equal(rec.phase, 'stopped'); assert.match(problemsOf(rec).join(), /stopped before/); bench.leave();
});

test('a real V2: 11 on the cable, 8 or 9 without it. It starts once the page has seen it full, and only once per charge', async () => {
  const w = world(); let bench = await w.bench(); const usb = await w.plug(fakeDs4({ unit: 3 })); usb.level = 11; await w.go(5); await w.pull(usb); w.reload(); bench = await w.bench();
  const other = await w.plug(fakeDs4({ bluetooth: true, unit: 4 })); other.level = 8; await w.go(2); await assert.rejects(bench.start(), /has to see it full first/); await w.pull(other);
  const bt = await w.plug(fakeDs4({ bluetooth: true, unit: 3 })); bt.level = 8; await w.go(2); const rec = await bench.start(); await w.go(3); assert.equal(rec.phase, 'run'); assert.ok(rec.times.full < rec.times.bluetooth);
  await w.go(20, () => { bt.level = 7; }); assert.deepEqual(rec.steps.map(s => s.level), [7]); assert.match(rundownText(rec, {}), /NOTE: full on the cable, but about 80% as soon as it was unplugged/);
  await bench.stop(); await assert.rejects(bench.start(), /has to see it full first/); await w.pull(bt); // it has been running since
  // Hands-off with the same battery; but not when it was unplugged long ago.
  for (const [wait, phase] of [[60, 'run'], [1000, 'charge']]) {
    const c = await w.plug(fakeDs4({ unit: 3 })); c.level = 11; await w.go(2); const again = await bench.start(undefined, { charge: true }); await w.go(5); assert.equal(again.phase, 'full'); await w.pull(c); await w.go(wait);
    const b = await w.plug(Object.assign(fakeDs4({ bluetooth: true, unit: 3 }), { level: 8 })); await w.go(3); assert.equal(again.phase, phase); await bench.stop(); await w.pull(b);
  }
  bench.leave();
});

test('macOS switches an idle controller off after 15 minutes: asks for a button, and does not call that empty', async () => {
  const w = world(), bench = await w.bench({ idles: true }), d = await w.plug(fakeDs4({ bluetooth: true })); await w.go(2); const rec = await bench.start(), ask = () => bench.status().rundowns[0].prompt;
  await w.go(700); assert.match(ask(), /Running for/); await w.go(30); assert.match(ask(), /Press any button.*switches it off in 3 min/); d.button = true; await w.go(1); d.button = false; await w.go(5); assert.match(ask(), /Running for/);
  // L2 under a rubber band: it counts while the motors shake it, not when it is held still.
  d.l2 = 182; d.wobble = 3; await w.go(1500); assert.match(ask(), /Running for/); d.wobble = 0; await w.go(5); await w.go(730); assert.match(ask(), /rubber band/); d.l2 = 0; await w.go(5); assert.match(ask(), /Running for/);
  d.level = 9; await w.go(894); await w.pull(d); assert.equal(rec.phase, 'stopped'); assert.equal(runtime(rec), null); assert.match(problemsOf(rec).join(), /not empty \(about 90%\): macOS switched/); assert.doesNotMatch(rundownText(rec, {}), /shutoff/);
  // The end of a battery that really is empty is not affected, not even at that moment.
  const e = await w.plug(fakeDs4({ bluetooth: true, unit: 2 })); await w.go(2); const real = await bench.start(); await w.go(899, k => { e.level = Math.max(0, 10 - Math.floor(k / 80)); }); await w.pull(e); assert.equal(real.phase, 'empty'); assert.ok(valid(real), problemsOf(real).join()); await bench.stop(); bench.leave();
});

test('a reload goes on with the run; a controller that is gone ends it', async () => {
  const w = world(); let bench = await w.bench(); const d = await w.plug(fakeDs4({ bluetooth: true })); await w.go(2); await bench.start(); await w.go(120); await bench.saving;
  w.reload(); w.t += 2000; bench = await w.bench(); assert.equal(w.reloads, true); await w.go(60); const rec = bench.list[0]; assert.equal(rec.phase, 'run'); assert.deepEqual(problemsOf(rec), []);
  await bench.saving; w.reload(); await w.pull(d); const last = w.t; w.t += H; bench = await w.bench(); bench.tick();
  assert.equal(bench.list[0].phase, 'empty'); near(bench.list[0].times.empty, last, 3000); assert.match(problemsOf(bench.list[0]).join(), /1 gap/);
});

test('a load that cannot be sent makes the run invalid', async () => {
  const w = world(), bench = await w.bench(); const d = await w.plug(fakeDs4({ bluetooth: true, broken: true })); await w.go(2); const rec = await bench.start(); await w.go(300);
  assert.match(bench.status().warnings.join(), /could not be sent/); d.level = 1; await w.go(20); await w.pull(d); assert.match(problemsOf(rec).join(), /load was not being sent.*felt no vibration/);
});

test('the same unit has the same key over USB and Bluetooth, another unit another one', async () => {
  const key = async o => { const d = fakeDs4(o); return unitKey(await d.receiveFeatureReport(o.bluetooth ? 5 : 2)); };
  assert.equal(await key({ unit: 5 }), await key({ unit: 5, bluetooth: true })); assert.notEqual(await key({ unit: 5 }), await key({ unit: 6 })); assert.match(await key({ unit: 5 }), /^[0-9a-f]{8}$/);
  assert.equal(unitKey(new DataView(new ArrayBuffer(37))), null); assert.equal(unitKey(new DataView(new ArrayBuffer(10))), null);
});

test('the guided test vibrates over Bluetooth too, but plays no tone there', async () => {
  world(); const { Controller } = await import('../js/hid.js'), d = fakeDs4({ bluetooth: true }), c = new Controller({ onSample() {}, onChange() {} }); await c.open(d); assert.equal(c.bus, 'Bluetooth');
  await c.output('heavy'); assert.deepEqual(d.reports[0].slice(0, 8), [0x11, 0xc4, 0, 3, 0, 0, 0, 255]); await assert.rejects(c.output('tone'), /USB cable/); await c.close();
});
