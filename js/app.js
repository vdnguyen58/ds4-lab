// Wires the controller, recorder, guided test, report and page together, and exposes window.ds4lab.
import { Controller, EDGE_MESSAGE } from './hid.js';
import { nameOf } from './parser.js';
import { Store } from './store.js';
import { Recorder } from './recorder.js';
import { Protocol } from './protocol.js';
import { analyze } from './analysis.js';
import { reportText, reportJson, controllerText } from './report.js';
import { exportText } from './export.js';
import { Bench } from './bench.js';
import { rundownText, rundownExport, runtime, valid } from './rundown.js';
import { showRundown, showRundownReport, showSettings } from './rundown-ui.js';
import * as ui from './ui.js';

const { $ } = ui;
const store = new Store();
const recorder = new Recorder(store, e => message(`Saving failed: ${e.message}. Keep this page open.`));
let live = null;          // last sample
let shown = null;         // { meta, rec } of the session in the report
let detail = false;       // long report on the page
let autoStop = false;     // the guided test started the recording, so it also ends it
let finished = false;     // the guided test ended with this sample
let sameController = false; // the last session's controller is still connected, so its steps can be redone

const protocol = new Protocol((type, id, marker) => {
  if (type === 'skipped') recorder.rec?.skipped.push(marker);
  if (type === 'finished') finished = true;
  if (type === 'answer' && recorder.rec) recorder.rec.answers = { ...recorder.rec.answers, [id]: marker };
}, name => controller.output(name).catch(e => message(e.message)));
const controller = new Controller({
  onProblem: text => message(text),
  onTone: problem => { if (recorder.rec && protocol.running) recorder.rec.answers = { ...recorder.rec.answers, toneProblem: problem }; },
  onChange: () => {
    if (!controller.device) unplugged(); else { ui.setFamily(controller.family); live = null; }
    if (controller.edge) message(EDGE_MESSAGE); else if ($('message').textContent === EDGE_MESSAGE) message();
    refresh();
  },
  onSample: (t, s) => {
    live = s;
    if (!recorder.active) return;
    ui.track(s);
    recorder.push(t, s, protocol.feed(t, s));
    if (finished) { finished = false; if (autoStop) stop(); else render(); }
  },
});

const bench = new Bench({ store, onProblem: text => message(text), onChange: () => showBench() });
let shownRundown = null;  // id of the rundown in its report

function message(text = '') { $('message').textContent = text; $('message').hidden = !text; }
const guarded = fn => async (...a) => { message(); try { return await fn(...a); } catch (e) { message(e.message); } };

// ---------- actions ----------
async function start(label = $('label').value) {
  if (recorder.active) throw new Error('Already collecting. Stop first.');
  if (bench.on) throw new Error('The battery rundown is open. Close it first.');
  if (!controller.device) throw new Error('Connect the controller first.');
  $('label').value = label = String(label).trim();
  protocol.reset(); protocol.family = controller.family; protocol.model = controller.info().model; ui.resetTraces(); autoStop = false; finished = false;
  await recorder.start(label, controller.info());
  sameController = true; shown = { meta: recorder.meta, rec: recorder.rec };
  render(); refresh(); await listSessions();
  return status();
}

async function stop() {
  if (!recorder.active) return status();
  protocol.cancel();
  const saving = recorder.stop();
  shown = { meta: recorder.meta, rec: recorder.rec };
  render(); refresh(); await saving; await listSessions();
  return status();
}

async function runProtocol(label) {
  if (protocol.running) return protocol.current();
  if (!recorder.active) { await start(label); autoStop = true; }
  protocol.start(); refresh();
  return protocol.current();
}

async function redoStep(id) {
  if (!recorder.active) {
    if (!sameController || !recorder.rec) throw new Error('This controller has no test to continue. Run a full test first.');
    recorder.resume(); autoStop = true; shown = { meta: recorder.meta, rec: recorder.rec };
  }
  protocol.redo(id); refresh(); await listSessions();
  return protocol.current();
}

function answer(yes) { protocol.answer(yes); return protocol.current(); }

function skipStep() { protocol.skip(); if (finished) { finished = false; if (autoStop) stop(); } refresh(); return protocol.current(); }

// Never deletes saved data: it closes the current session and starts an empty one, or empties the report.
async function clear() {
  if (recorder.active) { const { label } = recorder.meta; await stop(); return start(label); }
  shown = null; render(); await listSessions();
  return status();
}

function unplugged() {
  sameController = false; live = null;
  if (recorder.active) { stop(); message('Controller unplugged. The session was saved and closed.'); }
  $('label').value = ''; // the next controller is another unit
}

// ---------- sessions and reports ----------
async function load(id) {
  if (id === undefined || id === null) {
    if (recorder.rec) return { meta: recorder.meta, rec: recorder.rec };
    const last = (await store.list()).at(-1); if (!last) return null;
    id = last.id;
  }
  id = Number(id);
  return recorder.meta?.id === id ? { meta: recorder.meta, rec: recorder.rec } : store.load(id);
}

async function report(id, format = 'text') {
  const s = await load(id); if (!s) return 'No sessions yet.';
  shown = s; render(); listSessions();
  const a = analyze(s.rec);
  if (format === 'json') return reportJson(a, s.meta);
  if (format === 'text' || format === 'details') return reportText(a, s.meta, format === 'details');
  if (format === 'controller') return controllerText(s.meta.device);
  throw new Error('Format must be text, details, controller or json');
}

async function exportSession(id, format = 'csv') {
  const s = await load(id); if (!s) throw new Error('No sessions yet.');
  return exportText(s.meta, s.rec, format);
}

async function sessions() {
  return (await store.list()).map(({ id, label, startedAt, endedAt, device, n }) => ({ id, label, startedAt, samples: n, seconds: Math.round(n / 250), type: device ? nameOf(device) : null, model: device?.model ?? null, board: device?.board ?? null,
    state: id === recorder.meta?.id && recorder.active ? 'collecting' : endedAt ? 'complete' : 'interrupted' }));
}

async function remove(id) {
  await store.delete(id);
  if (recorder.meta?.id === id) { recorder.meta = recorder.rec = null; sameController = false; }
  if (shown?.meta.id === id) shown = null;
  render(); await listSessions();
}

async function save(id, format) {
  const s = await load(id);
  const name = (s.meta.label || 'unlabelled').replace(/[^\w-]+/g, '') || 'unit';
  download(exportText(s.meta, s.rec, format), `${s.meta.device?.family ?? 'ds4'}-${name}-session-${s.meta.id}.${format}`);
}

function download(text, name) {
  const url = URL.createObjectURL(new Blob([text]));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function status() {
  const d = controller.info();
  return { connected: !!d, type: d ? nameOf(d) : null, model: d?.model ?? null, board: d?.board ?? null, pid: d?.pid ?? null, bus: d?.bus ?? null, rateHz: controller.rateHz, collecting: recorder.active,
    session: recorder.meta?.id ?? null, label: recorder.meta?.label ?? null, samples: recorder.rec?.n ?? 0, step: protocol.current().id ?? null, message: $('message').textContent || controller.error || null };
}

// ---------- battery rundown ----------
async function rundownMode(on = !bench.on) {
  if (on === bench.on) return;
  if (on) {
    if (recorder.active) throw new Error('Stop collecting first.');
    if (!controller.supported) throw new Error(controller.error);
    await controller.pause(); await bench.enter();
  } else { bench.leave(); await controller.resume(); }
  refresh();
}
async function startRundown(id, options) {
  await rundownMode(true);
  // Just opened: the first battery reading takes a moment.
  for (let i = 0; i < 40 && (!bench.pads.size || [...bench.pads.values()].some(p => p.level === null)); i++) await new Promise(ok => setTimeout(ok, 50));
  const rec = await bench.start(id, options); shownRundown = rec.id; showBench(); return rundownStatus();
}
async function stopRundown(id) { shownRundown = (await bench.stop(id)).id; showBench(); return rundownReport(shownRundown); }
const rundownStatus = () => bench.status();
function rundownReport(id, format = 'text') {
  if ((id === undefined || id === null) && !bench.list.length) return 'No rundown yet.';
  const rec = bench.record(id); shownRundown = rec.id; showBench();
  return format === 'text' ? rundownText(rec, bench.baselines, bench.settings) : rundownExport(rec, format, bench.baselines, bench.settings);
}
const exportRundown = async (id, format = 'csv') => { const rec = bench.record(id); return rundownExport(rec, format, bench.baselines, bench.settings); };
async function setBaseline(id) { const base = await bench.setBaseline(id); return { ...base, load: { ...base.load }, model: bench.record(base.id).model }; }
async function setCapacity(id, ah) { const rec = await bench.setAh(id, ah); return rundownReport(rec.id); }
const rundowns = () => bench.list.map(r => ({ id: r.id, label: r.label, model: r.model, startedAt: new Date(r.createdAt).toISOString(), phase: r.phase, minutes: runtime(r) === null ? null : Math.round(runtime(r) / 60000), valid: valid(r), ah: r.ah, baseline: bench.baselines[r.model]?.id === r.id }));

function saveRundown(id, format) {
  const rec = bench.record(id); download(rundownExport(rec, format, bench.baselines, bench.settings), `rundown-${rec.model}-${rec.label.replace(/[^\w-]+/g, '') || 'unit'}-${rec.id}.${format}`);
}
const TITLE = document.title;
function showBench() {
  showRundown(bench, shownRundown, { start: guarded(startRundown), stop: guarded(stopRundown), ah: guarded(setCapacity), show: guarded(id => rundownReport(id)), baseline: guarded(async id => { await setBaseline(id); rundownReport(id); }), save: guarded(saveRundown), remove: guarded(async id => { await bench.remove(id); if (shownRundown === id) shownRundown = null; showBench(); }) });
  const rec = bench.list.find(r => r.id === shownRundown); showRundownReport(rec ? rundownText(rec, bench.baselines, bench.settings) : 'No rundown yet.');
  // The tab's title can be read when the tab is in the background.
  const phases = bench.running.map(r => r.rec.phase), wanted = bench.running.some(r => r.rec.phase === 'run' && bench.idle(r) >= 720000) ? 'PRESS A BUTTON on the controller' : phases.includes('full') ? 'FULL: unplug, press PS' : phases.includes('empty') ? 'EMPTY: plug in' : phases.includes('run') && document.visibilityState === 'hidden' ? 'KEEP THIS TAB IN FRONT' : TITLE;
  if (document.title !== wanted) document.title = wanted;
}

// ---------- page ----------
function render() { ui.showReport(shown ? reportText(analyze(shown.rec), shown.meta, detail) : 'No report yet.'); }

async function listSessions() {
  ui.showSessions((await store.list()).reverse(), { current: recorder.active ? recorder.meta.id : null, shown: shown?.meta.id, on: { show: guarded(id => report(id)), save: guarded(save), remove: guarded(remove) } });
}

function refresh() {
  const d = controller.info(), on = recorder.active, c = $('connection');
  c.textContent = d ? `Connected: ${nameOf(d)}, ${d.board}, pid ${d.pid}, ${d.bus}, ${controller.rateHz} Hz` : controller.error || 'Not connected. Plug the controller in with a USB cable.';
  if (d && controller.error) c.textContent += `. ${controller.error}`;
  if (bench.on) c.textContent = `Battery rundown: ${bench.pads.size} controller${bench.pads.size === 1 ? '' : 's'} connected`;
  c.className = d || bench.pads.size ? 'on' : '';
  $('connect').disabled = !controller.supported; $('connect').textContent = d ? 'Change controller' : 'Connect controller';
  $('rundown-mode').disabled = !controller.supported || on || bench.running.length > 0; $('rundown-mode').textContent = bench.on ? 'Close battery rundown' : 'Battery rundown'; $('rundown-mode').setAttribute('aria-pressed', bench.on);
  $('run-test').disabled = !d || protocol.running;
  $('toggle').disabled = !d && !on; $('toggle').textContent = on ? 'Stop collecting' : 'Start collecting'; $('toggle').setAttribute('aria-pressed', on);
  $('recording').textContent = on ? `Collecting ${recorder.meta.label || 'unlabelled'}: ${Math.round(recorder.rec.n / 250)} s, ${recorder.rec.n} samples` : 'Not collecting';
  for (const b of $('steps').children) b.disabled = !on && !sameController;
  ui.showGuide(protocol.current(), protocol.outcome);
  if (live) ui.showValues(live);
  const pad = d ?? shown?.meta.device; ui.showController(pad?.details ? controllerText(pad) : '');
}

function frame() { if (live) ui.drawLive(live); if (protocol.running) ui.showGuide(protocol.current(), protocol.outcome); requestAnimationFrame(frame); }

function press(id, on) { $(id).setAttribute('aria-pressed', on); return on; }
function largeText(on) { document.documentElement.classList.toggle('large', press('large-text', on)); localStorage.setItem('large-text', on ? '1' : ''); }

$('connect').onclick = guarded(() => { if (bench.on) { bench.makeSound(); return bench.request(); } return controller.request(); });
$('rundown-mode').onclick = guarded(() => { bench.makeSound(); return rundownMode(); });
$('rundown-save').onclick = guarded(async () => showSettings(await bench.set({ motors: Number($('rundown-motors').value), color: $('rundown-color').value, ok: Number($('rundown-ok').value), worn: Number($('rundown-worn').value) })));
$('copy-rundown').onclick = guarded(async () => { await navigator.clipboard.writeText($('rundown-report').textContent); $('copy-rundown').textContent = 'Copied'; setTimeout(() => { $('copy-rundown').textContent = 'Copy result'; }, 1500); });
document.addEventListener('visibilitychange', () => bench.visibility());
addEventListener('click', () => { if (bench.running.length) bench.makeSound(); });
$('toggle').onclick = guarded(() => recorder.active ? stop() : start());
$('run-test').onclick = guarded(() => runProtocol());
$('skip-step').onclick = guarded(skipStep);
for (const [id, yes] of [['yes', true], ['no', false], ['again', 'again']]) $(`answer-${id}`).onclick = guarded(() => answer(yes));
$('redo-step').onclick = guarded(() => redoStep());
$('end-test').onclick = guarded(async () => { if (autoStop) await stop(); else protocol.cancel(); refresh(); });
$('copy-controller').onclick = guarded(async () => { await navigator.clipboard.writeText($('controller-info').textContent); $('copy-controller').textContent = 'Copied'; setTimeout(() => { $('copy-controller').textContent = 'Copy info'; }, 1500); });
$('large-text').onclick = () => largeText(!document.documentElement.classList.contains('large'));
$('details').onclick = () => { detail = press('details', !detail); render(); };
$('copy-report').onclick = guarded(async () => { await navigator.clipboard.writeText($('report').textContent); $('copy-report').textContent = 'Copied'; setTimeout(() => { $('copy-report').textContent = 'Copy report'; }, 1500); });
$('label').onchange = () => { if (recorder.active) { recorder.meta.label = $('label').value.trim(); recorder.flush().then(listSessions); } };
matchMedia('(prefers-color-scheme: dark)').onchange = ui.readColors;
addEventListener('pageshow', () => { bench.leaving = false; });
addEventListener('pagehide', () => { bench.leaving = true; controller.output('off').catch(() => {}); if (recorder.active) recorder.flush(); for (const r of bench.running) bench.save(r.rec); });

ui.buildStatic(guarded(redoStep));
ui.readColors();
largeText(!!localStorage.getItem('large-text'));
refresh();

// Everything the connected controller told about itself; usage() is its counters. null without a DS5.
const info = () => controller.info() || null;
const usage = () => controller.details && controller.device ? controller.details.usage : null;

window.ds4lab = window.padlab = {
  info, usage,
  status, start, stop, clear, sessions, report, exportSession, runProtocol, skipStep, redoStep, answer,
  startRundown, stopRundown, rundownStatus, setBaseline, setCapacity, rundowns, rundownReport, exportRundown, rundownSettings: async change => { const s = change ? await bench.set(change) : bench.settings; showSettings(s); return { ...s }; },
  currentStep: () => protocol.current(),
  ready: (async () => {
    await store.open();
    navigator.storage?.persist?.();
    shown = await load(); render(); await listSessions();
    const going = await bench.load(); shownRundown = bench.list.at(-1)?.id ?? null; showSettings(bench.settings);
    controller.paused = going; await controller.init();
    if (going && controller.supported) await bench.enter(); // a rundown goes on after a reload
    showBench();
    setInterval(refresh, 250);
    setInterval(() => { if (recorder.active && shown?.rec === recorder.rec) render(); }, 3000);
    requestAnimationFrame(frame);
    return 'ready';
  })(),
};
window.ds4lab.ready.catch(e => message(`Could not start: ${e.message}`));
