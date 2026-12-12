/* Pure helpers shared with the Mac app's RhymeKit (TextExport, Tags, VersionPolicy, ZipArchive, NotebookBackup, Palette, Theme).
   Each function mirrors its Swift twin; app/test/lib.test.js holds the same cases as the Swift tests. */
(function (root) {
'use strict';

// ---------- TextExport ----------
const trim = (s) => s.replace(/^\s+|\s+$/g, '');
const TextExport = {
  plain(title, body) {
    const t = title.trim();
    return (t ? t + '\n\n' : '') + trim(body) + '\n';
  },
  markdown(title, body, isSong) {
    const out = [];
    const t = title.trim();
    if (t) out.push('# ' + t, '');
    for (const raw of body.split('\n')) {
      const line = raw.trim();
      if (isSong && line.startsWith('[') && line.endsWith(']') && line.length > 2) out.push('', '## ' + line.slice(1, -1));
      else if (isSong && line.startsWith('#')) out.push('> ' + line.replace(/^#+/, '').trim());
      else if (isSong && line) out.push(line + '  ');
      else out.push(raw);
    }
    return out.join('\n').replace(/^\n+|\n+$/g, '') + '\n';
  },
  fileName(title, fallback = 'Untitled') {
    const cleaned = Array.from(title).map((c) => (/[\/\\:*?"<>|\u0000-\u001f\u007f-\u009f]/.test(c) ? ' ' : c)).join('')
      .split(/\s+/).filter(Boolean).join(' ');
    return cleaned ? Array.from(cleaned).slice(0, 80).join('') : fallback;
  },
};

// ---------- Tags ----------
const Tags = {
  maxLength: 24,
  normalize(raw) {
    const cleaned = raw.trim().replace(/^#+/, '').toLowerCase().split(/\s+/).filter(Boolean).join('-');
    return Array.from(cleaned).slice(0, Tags.maxLength).join('');
  },
  parse(text) {
    const seen = new Set(), out = [];
    for (const piece of text.split(/[,\n;]/)) {
      const t = Tags.normalize(piece);
      if (t && !seen.has(t)) { seen.add(t); out.push(t); }
    }
    return out;
  },
  counts(lists) {
    const c = new Map();
    for (const l of lists) for (const t of l) c.set(t, (c.get(t) || 0) + 1);
    return [...c].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : 1));
  },
};

// ---------- VersionPolicy ----------
const VersionPolicy = {
  minimumInterval: 5 * 60 * 1000, minimumChange: 12, keepLatest: 60,
  shouldSnapshot(lastBody, newBody, lastDate, now) {
    if (!newBody.trim()) return false;
    if (lastBody == null || lastDate == null) return true;
    if (now - lastDate < VersionPolicy.minimumInterval) return false;
    return VersionPolicy.changedCharacters(lastBody, newBody) >= VersionPolicy.minimumChange;
  },
  changedCharacters(a, b) {
    let head = 0;
    while (head < a.length && head < b.length && a.charCodeAt(head) === b.charCodeAt(head)) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a.charCodeAt(a.length - 1 - tail) === b.charCodeAt(b.length - 1 - tail)) tail++;
    return Math.max(a.length, b.length) - head - tail;
  },
  indexesToPrune(dates) {
    if (dates.length <= VersionPolicy.keepLatest) return [];
    return dates.map((d, i) => [d, i]).sort((x, y) => x[0] - y[0]).slice(0, dates.length - VersionPolicy.keepLatest).map((x) => x[1]);
  },
  lineDiff(oldText, newText) {
    const counts = (s) => { const c = new Map(); for (const l of s.split('\n')) { const t = l.trim(); if (t) c.set(t, (c.get(t) || 0) + 1); } return c; };
    const o = counts(oldText), n = counts(newText);
    let added = 0, removed = 0;
    for (const [k, v] of n) added += Math.max(0, v - (o.get(k) || 0));
    for (const [k, v] of o) removed += Math.max(0, v - (n.get(k) || 0));
    return { added, removed, isEmpty: added === 0 && removed === 0 };
  },
};

// ---------- ZipArchive (stored entries) ----------
const CRC = (() => { const t = []; for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t.push(c >>> 0); } return t; })();
const Zip = {
  crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; },
  make(entries) {
    const enc = new TextEncoder(); const parts = []; const central = []; let offset = 0;
    const u16 = (v) => [v & 255, (v >> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    for (const e of entries) {
      const name = enc.encode(e.path), data = e.data, crc = Zip.crc32(data), d = new Date(e.date || Date.now());
      const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
      const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
      const local = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(time), ...u16(date), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
      parts.push(local, name, data);
      central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(time), ...u16(date), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
      offset += local.length + name.length + data.length;
    }
    const cenSize = central.reduce((a, p) => a + p.length, 0);
    const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(cenSize), ...u32(offset), ...u16(0)]);
    const all = [...parts, ...central, end]; const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0)); let p = 0;
    for (const x of all) { out.set(x, p); p += x.length; }
    return out;
  },
  readEntries(zip) {
    const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength); const dec = new TextDecoder();
    let end = zip.length - 22; while (end >= 0 && dv.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('not a zip');
    const count = dv.getUint16(end + 10, true); let p = dv.getUint32(end + 16, true); const out = [];
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('not a zip');
      if (dv.getUint16(p + 10, true) !== 0) throw new Error('unsupported');
      const crc = dv.getUint32(p + 16, true), size = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      const name = dec.decode(zip.subarray(p + 46, p + 46 + nl));
      const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      const data = zip.slice(ds, ds + size);
      if (Zip.crc32(data) !== crc) throw new Error('bad crc');
      out.push({ path: name, data }); p += 46 + nl + xl + cl;
    }
    return out;
  },
};

// ---------- NotebookBackup ----------
const NotebookBackup = {
  files(notes, includeLocked = false) {
    const used = new Set(), out = [];
    for (const n of notes) {
      if (!includeLocked && n.isLocked) continue;
      const folder = TextExport.fileName(n.folder || '', '').split('..').join(' ').trim();
      const dir = folder ? folder + '/' : '';
      let base = TextExport.fileName(n.title || '').split('..').join(' ').trim() || 'Untitled';
      let name = base, path = dir + name + '.txt', k = 2;
      while (used.has(path.toLowerCase())) { name = base + ' ' + k; path = dir + name + '.txt'; k++; }
      used.add(path.toLowerCase());
      out.push({ path, text: TextExport.plain(n.title || '', n.body || ''), date: n.updatedAt });
    }
    return out;
  },
  archive(notes, includeLocked = false) {
    const enc = new TextEncoder();
    return Zip.make(NotebookBackup.files(notes, includeLocked).map((f) => ({ path: f.path, data: enc.encode(f.text), date: f.date })));
  },
  importedNote(fileName, text) {
    const leaf = fileName.split('/').pop();
    const title = leaf.replace(/\.[^.]*$/, '');
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    if (lines.length && lines[0].trim() === title) { lines.shift(); if (lines.length && !lines[0].trim()) lines.shift(); }
    return { title, body: trim(lines.join('\n')) };
  },
};

// ---------- Palette & Theme (numbers copied from Palette.swift and Theme.swift) ----------
function hsb(h, s, b, a = 1) {
  const k = (n) => (n + h * 6) % 6, f = (n) => b - b * s * Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return `rgba(${Math.round(f(5) * 255)},${Math.round(f(3) * 255)},${Math.round(f(1) * 255)},${+a.toFixed(3)})`;
}
const Palette = {
  hues: [0.59, 0.99, 0.41, 0.77, 0.11, 0.50, 0.90, 0.31, 0.67, 0.04, 0.45, 0.84],
  hue(i) { const n = Palette.hues.length; return Palette.hues[((i % n) + n) % n]; },
  fill(i, strength, dark) { const s = Math.min(1, Math.max(0, strength)); return hsb(Palette.hue(i), dark ? 0.52 : 0.62, dark ? 0.96 : 0.90, dark ? 0.09 + 0.27 * s : 0.08 + 0.28 * s); },
  edge(i, strength, dark) { const s = Math.min(1, Math.max(0, strength)); return hsb(Palette.hue(i), dark ? 0.55 : 0.68, dark ? 0.98 : 0.82, dark ? 0.16 + 0.42 * s : 0.14 + 0.42 * s); },
  swatch(i) { return hsb(Palette.hue(i), 0.65, 0.95); },
};
const rgb = (r, g, b) => `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
const Themes = {
  studio: { label: 'Studio', scheme: null, accent: hsb(0.62, 0.55, 0.80), page: (dark) => dark ? hsb(0.72, 0.10, 0.105) : rgb(0.985, 0.968, 0.938) },
  paper: { label: 'Paper', scheme: 'light', accent: hsb(0.60, 0.60, 0.72), page: () => rgb(0.993, 0.991, 0.984) },
  sepia: { label: 'Sepia', scheme: 'light', accent: hsb(0.06, 0.62, 0.66), page: () => rgb(0.945, 0.905, 0.822) },
  ink: { label: 'Ink', scheme: 'dark', accent: hsb(0.11, 0.50, 0.92), page: () => rgb(0.075, 0.075, 0.082) },
  midnight: { label: 'Midnight', scheme: 'dark', accent: hsb(0.50, 0.55, 0.90), page: () => hsb(0.62, 0.62, 0.17) },
};

// ---------- MovedNotice (web only) ----------
// One-time notice after the move from ematille.com/app/ to ematille.com/scheme/app/ (the old address adds ?moved=1).
const MovedNotice = {
  shouldShow(search, dismissed) {
    return !dismissed && String(search).replace(/^\?/, '').split('&').includes('moved=1');
  },
  stripParam(search) {
    const rest = String(search).replace(/^\?/, '').split('&').filter((p) => p && p !== 'moved=1');
    return rest.length ? '?' + rest.join('&') : '';
  },
};

const api = { TextExport, Tags, VersionPolicy, Zip, NotebookBackup, Palette, Themes, hsb, MovedNotice };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SchemeLib = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
