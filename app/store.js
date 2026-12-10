/* Notes and drafts live in this browser (IndexedDB). Nothing is sent anywhere.
   In the Windows app (window.__TAURI__), they live as text files in the notes folder instead: see filestore.js. */
(function (root) {
'use strict';
const DB = 'scheme', VER = 1;
let dbp;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('notes', { keyPath: 'uid' });
      const v = db.createObjectStore('versions', { keyPath: 'id', autoIncrement: true });
      v.createIndex('uid', 'uid');
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
async function tx(stores, mode, fn) {
  const db = await open(); const t = db.transaction(stores, mode); const out = await fn(...[].concat(stores).map((s) => t.objectStore(s)));
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); return out;
}
const Store = {
  allNotes: () => tx('notes', 'readonly', (s) => wrap(s.getAll())),
  putNote: (n) => tx('notes', 'readwrite', (s) => wrap(s.put(n))),
  async deleteNote(uid) {
    await tx('notes', 'readwrite', (s) => wrap(s.delete(uid)));
    const vs = await Store.versions(uid);
    await tx('versions', 'readwrite', (s) => Promise.all(vs.map((v) => wrap(s.delete(v.id)))));
  },
  versions: (uid) => tx('versions', 'readonly', (s) => wrap(s.index('uid').getAll(uid))).then((l) => l.sort((a, b) => b.date - a.date)),
  addVersion: (v) => tx('versions', 'readwrite', (s) => wrap(s.add(v))),
  deleteVersions: (ids) => tx('versions', 'readwrite', (s) => Promise.all(ids.map((i) => wrap(s.delete(i))))),
};
const tauri = root.__TAURI__;
root.SchemeApp = { native: !!tauri };
if (tauri) {
  const call = (cmd, args) => tauri.core.invoke(cmd, args);
  root.SchemeStore = root.SchemeFileStore.create({
    list: () => call('fs_list'), read: (path) => call('fs_read', { path }), write: (path, text) => call('fs_write', { path, text }),
    rename: (from, to) => call('fs_rename', { from, to }), remove: (path) => call('fs_remove', { path }), root: () => call('notes_root'),
  });
} else root.SchemeStore = Store;
})(globalThis);
