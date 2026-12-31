// IndexedDB: one record per session, plus its samples in chunks keyed by [session id, index of the first sample].
import { Recording } from './recording.js';

const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const finished = tx => new Promise((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error || new Error('Saving was aborted')); });
const chunksOf = id => IDBKeyRange.bound([id, 0], [id, Infinity]);

export class Store {
  async open() {
    const r = indexedDB.open('ds4-lab', 2);
    r.onupgradeneeded = e => {
      if (e.oldVersion < 2) { r.result.createObjectStore('rundowns', { keyPath: 'id', autoIncrement: true }); r.result.createObjectStore('settings', { keyPath: 'key' }); }
      if (e.oldVersion >= 1) return;
      r.result.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true });
      r.result.createObjectStore('chunks', { keyPath: ['id', 'from'] });
    };
    const blocked = new Promise((_, no) => { r.onblocked = () => no(new Error('Another tab still has an older version of this page open. Close it, then reload.')); });
    this.db = await Promise.race([done(r), blocked]);
    this.db.onversionchange = () => this.db.close();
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

  // Battery rundowns: one record each, with its log inside. Without an id it gets one, which is returned.
  putRundown(rec) { return done(this.db.transaction('rundowns', 'readwrite').objectStore('rundowns').put(rec)); }
  rundowns() { return done(this.db.transaction('rundowns').objectStore('rundowns').getAll()); }
  deleteRundown(id) { return done(this.db.transaction('rundowns', 'readwrite').objectStore('rundowns').delete(id)); }
  async setting(key) { return (await done(this.db.transaction('settings').objectStore('settings').get(key)))?.value; }
  putSetting(key, value) { return done(this.db.transaction('settings', 'readwrite').objectStore('settings').put({ key, value })); }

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
