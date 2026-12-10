/* Notes as plain text files, for the Windows app. Same interface as SchemeStore (store.js), plus rescan().
   Each note is one .txt file holding exactly its body. Titles, kinds, tags and pins live in .scheme/notes.json;
   each note's drafts live in .scheme/history/<uid>.json. Every public call runs one at a time, in order. */
(function (root) {
'use strict';
const META = '.scheme/notes.json';
const lib = () => (typeof module !== 'undefined' && module.exports ? require('./lib.js') : root.SchemeLib);
const clean = (s) => s.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
const histPath = (uid) => '.scheme/history/' + String(uid).replace(/[^A-Za-z0-9_-]/g, '_') + '.json';
const lower = (p) => p.toLowerCase();
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const extOf = (p) => { const m = /\.[^./]+$/.exec(p); return m ? m[0] : '.txt'; };
const stemOf = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
const newUid = () => (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const FIELDS = ['title', 'isPinned', 'createdAt', 'updatedAt', 'kind', 'folder', 'tags'];

function create(fs) {
  const { TextExport, NotebookBackup } = lib();
  // A name Windows will keep as given: no leading dots (those files are hidden from the list), no trailing dots or
  // spaces (Windows drops them), and no device names such as CON or NUL.
  const safe = (s, fallback) => {
    const t = TextExport.fileName(s || '', fallback).split('..').join(' ').trim().replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');
    return !t ? fallback : /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(t) ? t + '_' : t;
  };
  let queue = Promise.resolve();
  const run = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };
  let state = null; // uid -> { uid, path, mtime, body, ...FIELDS }

  const toNote = (e) => ({ uid: e.uid, title: e.title, body: e.body, isPinned: !!e.isPinned, createdAt: e.createdAt, updatedAt: e.updatedAt, kind: e.kind, folder: e.folder || '', tags: (e.tags || []).slice() });

  async function saveMeta() {
    const notes = {};
    for (const e of state.values()) { const { body, uid, ...rest } = e; notes[uid] = rest; }
    await fs.write(META, JSON.stringify({ version: 1, notes }, null, 1));
  }

  async function load() {
    if (state) return;
    let m = null; const raw = await fs.read(META);
    if (raw) { try { m = JSON.parse(raw); } catch (_) { m = null; } }
    state = new Map();
    for (const [uid, e] of Object.entries((m && m.notes) || {})) state.set(uid, Object.assign({}, e, { uid, body: null }));
    await scan();
  }

  // Bring the list in line with the folder: new files become notes, edited files reload, missing files drop out.
  async function scan() {
    const files = await fs.list(); const onDisk = new Map(files.map((f) => [lower(f.path), f]));
    const seen = new Set(); let added = 0, changed = 0, removed = 0, dirty = false;
    for (const e of [...state.values()]) {
      const f = onDisk.get(lower(e.path)); const text = f ? (e.body == null || f.mtime !== e.mtime ? await fs.read(f.path) : e.body) : null;
      if (text == null) { state.delete(e.uid); removed++; dirty = true; continue; }
      seen.add(lower(f.path));
      if (e.body != null && f.mtime === e.mtime) continue;
      const body = clean(text);
      if (e.body != null && body !== e.body) { await pushVersion({ uid: e.uid, title: e.title, body: e.body, date: Date.now() }); changed++; }
      if (f.mtime !== e.mtime) { e.updatedAt = Date.now(); dirty = true; }
      e.body = body; e.mtime = f.mtime; e.path = f.path;
    }
    for (const f of files) {
      if (seen.has(lower(f.path))) continue;
      const text = await fs.read(f.path); if (text == null) continue;
      const { title, body } = NotebookBackup.importedNote(f.path, clean(text)), now = Date.now(), uid = newUid();
      state.set(uid, { uid, path: f.path, mtime: f.mtime, body, title, isPinned: false, createdAt: now, updatedAt: now, kind: 'note', folder: dirOf(f.path).split('/')[0], tags: [] });
      added++; dirty = true;
    }
    if (dirty) await saveMeta();
    return { added, changed, removed };
  }

  // The file a note should live in: its folder and title, then " 2", " 3"... past names already in use.
  async function targetPath(e, n) {
    const dir = safe(n.folder, ''), base = safe(n.title, 'Untitled') || 'Untitled', ext = e ? extOf(e.path) : '.txt';
    const prefix = dir ? dir + '/' : '';
    if (e && dirOf(e.path) === dir && extOf(e.path) === ext) {
      const stem = stemOf(e.path);
      if (stem === base || (stem.startsWith(base + ' ') && /^\d+$/.test(stem.slice(base.length + 1)))) return e.path;
    }
    const taken = new Set((await fs.list()).map((f) => lower(f.path)));
    for (const o of state.values()) taken.add(lower(o.path));
    if (e) taken.delete(lower(e.path));
    for (let k = 1; ; k++) { const p = prefix + base + (k === 1 ? '' : ' ' + k) + ext; if (!taken.has(lower(p))) return p; }
  }

  async function readHistory(uid) {
    const raw = await fs.read(histPath(uid));
    if (raw) { try { const h = JSON.parse(raw); if (h && Array.isArray(h.versions)) return h; } catch (_) { /* unreadable: start over */ } }
    return { next: 1, versions: [] };
  }
  async function pushVersion(v) {
    const h = await readHistory(v.uid);
    h.versions.push({ id: v.uid + '#' + h.next, uid: v.uid, title: v.title, body: v.body, date: v.date }); h.next++;
    await fs.write(histPath(v.uid), JSON.stringify(h));
  }

  return {
    allNotes: () => run(async () => { await load(); return [...state.values()].map(toNote); }),
    putNote: (n) => run(async () => {
      await load();
      const e = state.get(n.uid), path = await targetPath(e, n), body = String(n.body || '');
      let mtime = e && e.mtime, at = e ? e.path : path;
      if (e && e.path !== path) {
        try { mtime = await fs.rename(e.path, path); at = path; e.path = path; e.mtime = mtime; await saveMeta(); } catch (_) { /* name taken since we looked: keep the old file */ }
      }
      if (e && e.body !== body) {
        // Text that reached the file from elsewhere (another app, a sync) since we last read it goes to history first.
        const disk = await fs.read(at);
        if (disk != null && clean(disk) !== e.body && clean(disk) !== body) await pushVersion({ uid: n.uid, title: e.title, body: clean(disk), date: Date.now() });
      }
      if (!e || e.body !== body) mtime = await fs.write(at, body);
      const next = Object.assign(e || { uid: n.uid }, { path: at, mtime, body });
      for (const k of FIELDS) next[k] = k === 'tags' ? (n.tags || []).slice() : n[k];
      next.folder = n.folder || '';
      state.set(n.uid, next); await saveMeta();
    }),
    deleteNote: (uid) => run(async () => {
      await load(); const e = state.get(uid);
      if (e) { await fs.remove(e.path); state.delete(uid); }
      await fs.remove(histPath(uid)); await saveMeta();
    }),
    versions: (uid) => run(async () => (await readHistory(uid)).versions.slice().sort((a, b) => b.date - a.date || (+b.id.split('#').pop()) - (+a.id.split('#').pop()))),
    addVersion: (v) => run(() => pushVersion(v)),
    deleteVersions: (ids) => run(async () => {
      const byUid = new Map();
      for (const id of ids) { const uid = String(id).slice(0, String(id).lastIndexOf('#')); if (!byUid.has(uid)) byUid.set(uid, new Set()); byUid.get(uid).add(id); }
      for (const [uid, drop] of byUid) { const h = await readHistory(uid); h.versions = h.versions.filter((v) => !drop.has(v.id)); await fs.write(histPath(uid), JSON.stringify(h)); }
    }),
    rescan: () => run(async () => { if (!state) { await load(); return { added: 0, changed: 0, removed: 0 }; } return scan(); }),
    root: () => fs.root(),
  };
}

const api = { create };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SchemeFileStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
