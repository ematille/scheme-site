// In-memory stand-in for the Windows app's file operations (windows/notesfs), for filestore tests.
// Paths are relative and '/'-separated. Like NTFS, lookups ignore letter case by default.
function makeMemFs({ caseInsensitive = true } = {}) {
  const map = new Map(); // key -> { path, text, mtime }
  let clock = 1000;
  const key = (p) => (caseInsensitive ? p.toLowerCase() : p);
  const visible = (p) => /\.(txt|md)$/i.test(p) && !p.split('/').some((s) => s.startsWith('.'));
  const fs = {
    async list() { return [...map.values()].filter((f) => visible(f.path)).map((f) => ({ path: f.path, mtime: f.mtime })).sort((a, b) => (a.path < b.path ? -1 : 1)); },
    async read(p) { const f = map.get(key(p)); return f ? f.text : null; },
    async write(p, text) { const f = map.get(key(p)); const mtime = ++clock; map.set(key(p), { path: f ? f.path : p, text, mtime }); return mtime; },
    async rename(from, to) {
      const f = map.get(key(from)); if (!f) throw new Error('missing ' + from);
      if (map.has(key(to)) && key(to) !== key(from)) throw new Error('taken ' + to);
      map.delete(key(from)); const mtime = ++clock; map.set(key(to), { path: to, text: f.text, mtime }); return mtime;
    },
    async remove(p) { map.delete(key(p)); },
    async root() { return 'C:/Users/me/Documents/Scheme'; },
    // test helpers
    touch(p, text) { const f = map.get(key(p)); map.set(key(p), { path: f ? f.path : p, text, mtime: ++clock }); },
    del(p) { map.delete(key(p)); },
    files() { const o = {}; for (const f of map.values()) o[f.path] = f.text; return o; },
  };
  return fs;
}
module.exports = { makeMemFs };
