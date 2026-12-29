// Wires the controller, recorder, guided test, report and page together, and exposes window.ds4lab.
import { Controller, EDGE_MESSAGE } from './hid.js';
import { nameOf } from './parser.js';
import { Store } from './store.js';
import { Recorder } from './recorder.js';
import { Protocol } from './protocol.js';
import { analyze } from './analysis.js';
import { reportText, reportJson, controllerText } from './report.js';
import { exportText } from './export.js';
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

function message(text = '') { $('message').textContent = text; $('message').hidden = !text; }
const guarded = fn => async (...a) => { message(); try { return await fn(...a); } catch (e) { message(e.message); } };

// ---------- actions ----------
async function start(label = $('label').value) {
  if (recorder.active) throw new Error('Already collecting. Stop first.');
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
  const s = await load(id), url = URL.createObjectURL(new Blob([exportText(s.meta, s.rec, format)]));
  const name = (s.meta.label || 'unlabelled').replace(/[^\w-]+/g, '') || 'unit';
  Object.assign(document.createElement('a'), { href: url, download: `${s.meta.device?.family ?? 'ds4'}-${name}-session-${s.meta.id}.${format}` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function status() {
  const d = controller.info();
  return { connected: !!d, type: d ? nameOf(d) : null, model: d?.model ?? null, board: d?.board ?? null, pid: d?.pid ?? null, bus: d?.bus ?? null, rateHz: controller.rateHz, collecting: recorder.active,
    session: recorder.meta?.id ?? null, label: recorder.meta?.label ?? null, samples: recorder.rec?.n ?? 0, step: protocol.current().id ?? null, message: $('message').textContent || controller.error || null };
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
  c.className = d ? 'on' : '';
  $('connect').disabled = !controller.supported; $('connect').textContent = d ? 'Change controller' : 'Connect controller';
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

$('connect').onclick = guarded(() => controller.request());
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
addEventListener('pagehide', () => { controller.output('off').catch(() => {}); if (recorder.active) recorder.flush(); });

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
  currentStep: () => protocol.current(),
  ready: (async () => {
    await store.open();
    navigator.storage?.persist?.();
    shown = await load(); render(); await listSessions();
    await controller.init();
    setInterval(refresh, 250);
    setInterval(() => { if (recorder.active && shown?.rec === recorder.rec) render(); }, 3000);
    requestAnimationFrame(frame);
    return 'ready';
  })(),
};
window.ds4lab.ready.catch(e => message(`Could not start: ${e.message}`));
