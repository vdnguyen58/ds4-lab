// IndexedDB: one record per session, plus its samples in chunks keyed by [session id, index of the first sample].
import { Recording } from './recording.js';

const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const finished = tx => new Promise((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error || new Error('Saving was aborted')); });
const chunksOf = id => IDBKeyRange.bound([id, 0], [id, Infinity]);

export class Store {
  async open() {
    const r = indexedDB.open('ds4-lab', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true });
      r.result.createObjectStore('chunks', { keyPath: ['id', 'from'] });
    };
    this.db = await done(r);
    return this;
  }

  create(meta) { return done(this.db.transaction('sessions', 'readwrite').objectStore('sessions').add(meta)); }

  // The session record and its new samples go in together or not at all.
  save(meta, chunk, from) {
    const tx = this.db.transaction(['sessions', 'chunks'], 'readwrite');
    tx.objectStore('sessions').put(meta);
    if (chunk) tx.objectStore('chunks').put({ id: meta.id, from, ...chunk });
    return finished(tx);
  }

  list() { return done(this.db.transaction('sessions').objectStore('sessions').getAll()); }

  async load(id) {
    const tx = this.db.transaction(['sessions', 'chunks']);
    const [meta, chunks] = await Promise.all([done(tx.objectStore('sessions').get(id)), done(tx.objectStore('chunks').getAll(chunksOf(id)))]);
    if (!meta) throw new Error(`No session ${id}`);
    const rec = new Recording(Math.max(1024, meta.n));
    // A chunk saved again after a failed write covers the ones after it.
    for (const c of chunks) if (c.from === rec.n) rec.append(c);
    rec.skipped = meta.skipped || [];
    rec.answers = meta.answers ?? {};
    rec.family = meta.device?.family ?? 'ds4'; rec.model = meta.device?.model;
    return { meta, rec };
  }

  delete(id) {
    const tx = this.db.transaction(['sessions', 'chunks'], 'readwrite');
    tx.objectStore('sessions').delete(id); tx.objectStore('chunks').delete(chunksOf(id));
    return finished(tx);
  }
}
