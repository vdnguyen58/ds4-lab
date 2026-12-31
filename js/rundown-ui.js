// The battery rundown on the page. Cards and rows are kept and updated, so a click or typed text never gets lost.
import { $, el, set, coloured } from './ui.js';
import { active, runtime, valid, span, problemsOf } from './rundown.js';

const button = (id, text, act, className = '') => { const b = el('button', { textContent: text, id, className, onclick: () => act(b) }); b.dataset.testid = id; return b; };
const cards = new Map(), rows = new Map();

// Shows items as children of a list: make(item) builds one once, update(node, item) runs every time.
function sync(list, known, items, key, make, update, empty) {
  const keys = new Set(items.map(key));
  for (const [k, node] of known) if (!keys.has(k)) { node.remove(); known.delete(k); }
  items.forEach((item, i) => {
    const k = key(item); let node = known.get(k); if (!node) known.set(k, node = make(item));
    if (list.children[i] !== node) list.insertBefore(node, list.children[i] ?? null);
    update(node, item);
  });
  const none = list.querySelector('.none'); if (!items.length && !none) list.append(el('li', { className: 'none', textContent: empty })); else if (items.length) none?.remove();
}
const part = (node, name) => node.querySelector(`.${name}`);

export function showRundown(bench, shown, on) {
  const s = bench.status(); $('rundown').hidden = !s.on; if (!s.on) return;
  set($('rundown-warning'), s.warnings.join('. ')); $('rundown-warning').hidden = !s.warnings.length;

  $('rundown-idle').hidden = !s.idles;

  // One card per connected controller without a run, and one per run.
  const items = [...s.rundowns.map(r => ({ k: `run-${r.id}`, r })), ...s.controllers.filter(c => c.rundown === null).map(c => ({ k: `pad-${c.id}`, c }))];
  sync($('rundown-cards'), cards, items, x => x.k, ({ r, c }) => {
    const li = el('li', {}, el('div', { className: 'name' }), el('p', { className: 'prompt' }));
    if (r) li.append(button(`rundown-stop-${r.id}`, 'Stop', b => twice(b, 'Stop', 'Click again to stop', () => on.stop(r.id))));
    else {
      const label = el('input', { id: `rundown-label-${c.id}`, placeholder: '#14', maxLength: 60, ariaLabel: 'Unit label', autocomplete: 'off' }); label.dataset.testid = label.id;
      li.append(label, button(`rundown-start-${c.id}`, 'Start', () => on.start(c.id, { label: label.value }), 'primary'), button(`rundown-charge-${c.id}`, 'Charge first, then start by itself', () => on.start(c.id, { label: label.value, charge: true })));
    }
    li.dataset.testid = r ? `rundown-run-${r.id}` : `rundown-pad-${c.id}`; return li;
  }, (li, { r, c }) => {
    set(part(li, 'name'), r ? `${r.id}. ${r.label || 'unlabelled'}, ${r.model}` : `Controller ${c.id}: DS4 ${c.model} ${c.board}, ${c.bus}`);
    set(part(li, 'prompt'), r ? r.prompt : c.level === null ? 'Reading the battery...' : `Battery ${c.level > 11 ? 'charging error' : c.level === 11 ? 'full' : `about ${c.level * 10}%`}, cable ${c.cable ? 'plugged in' : 'unplugged'}`);
    li.className = r?.phase === 'full' || r?.phase === 'empty' ? 'act' : '';
  }, 'No DS4 connected. Click Connect controller. For Bluetooth, press PS on a controller that is paired with this computer.');

  sync($('rundowns'), rows, bench.list.filter(r => r.id).reverse(), r => r.id, rec => {
    const id = rec.id, ah = el('input', { id: `rundown-ah-${id}`, placeholder: 'Ah', inputMode: 'decimal', maxLength: 8, ariaLabel: 'Capacity in Ah' }); ah.dataset.testid = ah.id; if (rec.ah !== null) ah.value = rec.ah;
    ah.onchange = () => on.ah(id, ah.value);
    return el('li', {}, el('div', { className: 'name' }), ah, button(`rundown-show-${id}`, 'Show report', () => on.show(id)), button(`rundown-baseline-${id}`, 'Save as baseline', () => on.baseline(id)),
      button(`rundown-csv-${id}`, 'Save CSV', () => on.save(id, 'csv')), button(`rundown-json-${id}`, 'Save JSON', () => on.save(id, 'json')), button(`rundown-delete-${id}`, 'Delete', b => twice(b, 'Delete', 'Click again to delete', () => on.remove(id))));
  }, (li, rec) => {
    const ms = runtime(rec), base = bench.baselines[rec.model]?.id === rec.id, going = active(rec);
    set(part(li, 'name'), `${rec.id}. ${rec.label || 'unlabelled'}, ${rec.model}, ${new Date(rec.createdAt).toLocaleString()}: ${ms !== null ? span(ms) : going ? 'going' : 'not finished'}${problemsOf(rec).length ? ', INVALID' : ''}${base ? `, baseline for ${rec.model}` : ''}`);
    li.className = rec.id === shown ? 'shown' : '';
    li.querySelector('input').hidden = !rec.times.empty; li.querySelector(`#rundown-baseline-${rec.id}`).hidden = !valid(rec) || base; li.querySelector(`#rundown-delete-${rec.id}`).hidden = going;
  }, 'None yet.');
}

// Two clicks instead of a dialog: a dialog would block the agent's browser.
function twice(b, text, sure, act) { if (b.classList.contains('confirm')) { b.classList.remove('confirm'); b.textContent = text; return act(); } b.classList.add('confirm'); b.textContent = sure; setTimeout(() => { b.classList.remove('confirm'); b.textContent = text; }, 4000); }

export function showRundownReport(text) { if ($('rundown-report').textContent !== text) $('rundown-report').replaceChildren(...coloured(text)); }
export function showSettings(s) { $('rundown-motors').value = s.motors; $('rundown-color').value = s.color; $('rundown-ok').value = s.ok; $('rundown-worn').value = s.worn; }
