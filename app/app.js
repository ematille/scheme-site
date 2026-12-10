/* Scheme for the web and Windows. Mirrors the Mac app: notes library, rhyme highlighting, scheme sheet, history, export, backup. */
(function () {
'use strict';
const { TextExport, Tags, VersionPolicy, NotebookBackup, Palette, Themes } = SchemeLib;
const Store = SchemeStore;
const NATIVE = !!(globalThis.SchemeApp && SchemeApp.native), TAURI = globalThis.__TAURI__; // true inside the Windows app
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const KINDS = { song: 'Rhyme note', note: 'Plain note', journal: 'Journal' };
const MODES = [['key', 'Key'], ['full', 'All'], ['endOnly', 'End'], ['off', 'Off']];
const FONTS = [['serif', 'Serif (Literata)', 'Literata,Georgia,serif'], ['sans', 'Sans (Inter)', 'Inter,system-ui,sans-serif'], ['mono', 'Mono (JetBrains Mono)', '"JetBrains Mono",Consolas,monospace'], ['courier', 'Courier Prime', '"Courier Prime","Courier New",monospace'], ['georgia', 'Georgia', 'Georgia,serif']];
const DEFAULTS = { bpm: 90, beats: 4, spb: 3, theme: 'studio', font: 'serif', size: 20, lineSpacing: 1.6, hl: 'soft', pageWidth: 680, sensitivity: 'balanced', slant: true, multiWord: true, display: 'key', lastBackup: 0 };

let settings = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('scheme.settings') || '{}'));
let notes = [], current = null, engine = null, analysis = null, filter = 'all', query = '';
const sys = matchMedia('(prefers-color-scheme: dark)');

// ---------- settings & theme ----------
if (!settings.polish1) { if (settings.lineSpacing === 1.45) settings.lineSpacing = 1.6; settings.polish1 = 1; localStorage.setItem('scheme.settings', JSON.stringify(settings)); }
function saveSettings() { localStorage.setItem('scheme.settings', JSON.stringify(settings)); }
function isDark() { const t = Themes[settings.theme] || Themes.studio; return t.scheme ? t.scheme === 'dark' : sys.matches; }
function applyTheme() {
  const t = Themes[settings.theme] || Themes.studio, dark = isDark(), r = document.documentElement.style;
  const page = t.page(dark);
  r.setProperty('--page', page); r.setProperty('--ink', dark ? '#f2f2f5' : '#1d1d1f'); r.setProperty('--accent', t.accent);
  r.setProperty('--write', (FONTS.find((f) => f[0] === settings.font) || FONTS[0])[2]);
  r.setProperty('--size', settings.size + 'px'); r.setProperty('--lh', settings.lineSpacing); r.setProperty('--pw', settings.pageWidth + 'px');
  document.querySelector('meta[name=theme-color]').content = page;
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  if (NATIVE) TAURI.window.getCurrentWindow().setTheme(dark ? 'dark' : 'light').catch(() => {});
}
sys.addEventListener('change', () => { applyTheme(); render(); });

// ---------- notes ----------
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
function newNote(kind) {
  const n = { uid: uid(), title: kind === 'journal' ? new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }) : '', body: '', isPinned: false,
    createdAt: Date.now(), updatedAt: Date.now(), kind, folder: '', tags: [] };
  notes.unshift(n); Store.putNote(n); open(n.uid, true);
}
function preview(n) {
  for (const l of n.body.split('\n')) { const t = l.trim(); if (t && !t.startsWith('[') && !t.startsWith('#')) return t; }
  return '';
}
function visible() {
  const q = query.trim().toLowerCase();
  return notes.filter((n) => {
    if (filter === 'pinned' && !n.isPinned) return false;
    if (filter.startsWith('folder:') && n.folder !== filter.slice(7)) return false;
    if (filter.startsWith('tag:') && !(n.tags || []).includes(filter.slice(4))) return false;
    if (q && !(n.title + '\n' + n.body).toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => (b.isPinned - a.isPinned) || (b.updatedAt - a.updatedAt));
}
function renderFilter() {
  const sel = $('filter'); const folders = [...new Set(notes.map((n) => n.folder).filter(Boolean))].sort();
  const tags = Tags.counts(notes.map((n) => n.tags || []));
  sel.innerHTML = '<option value="all">All notes</option><option value="pinned">Pinned</option>' +
    folders.map((f) => `<option value="folder:${esc(f)}">Folder: ${esc(f)}</option>`).join('') + tags.map((t) => `<option value="tag:${esc(t.tag)}">#${esc(t.tag)} (${t.count})</option>`).join('');
  if (![...sel.options].some((o) => o.value === filter)) filter = 'all';
  sel.value = filter;
}
function renderList() {
  const ul = $('list'); const items = visible();
  ul.innerHTML = items.map((n) => `<li data-id="${esc(n.uid)}" aria-selected="${current && current.uid === n.uid}"><span class="when">${new Date(n.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span><b>${n.isPinned ? '&#128204; ' : ''}${esc(n.title.trim() || 'Untitled')}</b><small>${esc(preview(n)) || '&nbsp;'}</small></li>`).join('') ||
    '<li style="cursor:default"><small>No notes here yet.</small></li>';
}
async function open(id, focus) {
  if (current) await recordHistory(current, true);
  current = notes.find((n) => n.uid === id) || null;
  $('side').classList.remove('open');
  $('empty').hidden = !!current; $('page').hidden = !current;
  if (current) { $('title').value = current.title; $('body').value = current.body; fit(); $('ed').scrollTop = 0; if (focus) ($('title').value ? $('body') : $('title')).focus(); }
  render(); renderList();
}
let saveTimer, unsaved = false, leaving = false;
// A save that failed (a locked or unreachable file) stays pending, so the next keystroke or focus tries again.
function saveFailed() { unsaved = true; toast("Your latest changes couldn't be saved. Scheme will try again."); }
function touch() {
  if (!current) return;
  current.title = $('title').value; current.body = $('body').value; current.updatedAt = Date.now(); unsaved = true;
  clearTimeout(saveTimer); saveTimer = setTimeout(async () => { unsaved = false; try { await Store.putNote(current); } catch (e) { saveFailed(); return; } await recordHistory(current, false); renderList(); renderFilter(); }, 500);
}
async function recordHistory(n, force) {
  if (!n || !n.body) return;
  const vs = await Store.versions(n.uid), last = vs[0], now = Date.now();
  const worth = force ? (n.body.trim() && (!last || VersionPolicy.changedCharacters(last.body, n.body) >= VersionPolicy.minimumChange))
    : VersionPolicy.shouldSnapshot(last && last.body, n.body, last && last.date, now);
  if (!worth) return;
  await Store.addVersion({ uid: n.uid, title: n.title, body: n.body, date: now });
  const drop = VersionPolicy.indexesToPrune(vs.map((v) => v.date).concat([now])).filter((i) => i < vs.length).map((i) => vs[i].id);
  if (drop.length) await Store.deleteVersions(drop);
}

// ---------- rhyme rendering ----------
function analyze(text) {
  if (!engine || !current || current.kind !== 'song' || settings.display === 'off') return null;
  return engine.analyze(text, { keyOnly: settings.display === 'key', endOnly: settings.display === 'endOnly', sensitivity: settings.sensitivity, detectSlant: settings.slant, detectMultiWord: settings.multiWord });
}
function marks(text, a, dark, look) {
  look = look || settings.hl;
  let out = '', pos = 0;
  if (a) for (const h of a.highlights) {
    if (h.start < pos) continue;
    let style;
    if (look === 'underline') {
      style = 'background:transparent;' + (h.near ? `text-decoration:underline dotted;text-decoration-color:${dark ? 'rgba(255,255,255,.35)' : 'rgba(0,0,0,.3)'};text-decoration-thickness:2px;text-underline-offset:3px`
        : `text-decoration:underline;text-decoration-color:${Palette.edge(h.color, 0.5 + 0.5 * h.strength, dark)};text-decoration-thickness:2px;text-underline-offset:3px`);
    } else if (h.near) style = `background:${dark ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.06)'}`;
    else style = `background:${Palette.fill(h.color, h.strength, dark)}` + (look === 'bold' ? `;box-shadow:inset 0 0 0 1px ${Palette.edge(h.color, h.strength, dark)}` : '');
    out += esc(text.slice(pos, h.start)) + `<mark${h.near ? '' : ` data-f="${+h.family}" data-s="${+h.start}"`} style="${style}">` + esc(text.slice(h.start, h.end)) + '</mark>'; pos = h.end;
  }
  return out + esc(text.slice(pos));
}
// Section labels and "#" notes step back: a copy of the text sits above the textarea and washes those lines toward the page color.
function veil(text, a) {
  if (!a) return '';
  let out = '', pos = 0;
  for (const l of a.lines) {
    if (l.kind !== 'header' && l.kind !== 'note') continue;
    out += esc(text.slice(pos, l.start)) + '<span>' + esc(text.slice(l.start, l.end)) + '</span>'; pos = l.end;
  }
  return out + esc(text.slice(pos));
}
let renderTimer;
function render() {
  if (!current) return;
  hideTip();
  const text = $('body').value; analysis = analyze(text);
  $('body').placeholder = current.kind === 'song' ? 'Start writing. Words that sound alike get the same color.' : 'Start writing.';
  $('back').innerHTML = marks(text, analysis, isDark()) + '\n'; $('front').innerHTML = veil(text, analysis) + '\n';
  const m = $('meta');
  if (!text.trim()) m.textContent = '';
  else if (current.kind === 'song' && analysis) { const s = analysis.stats; m.textContent = `${s.lines} lines · ${s.families} rhyme ${s.families === 1 ? 'family' : 'families'} · ${Math.round(s.density * 100)}% of words rhyme`; }
  else if (current.kind === 'song' && !engine) m.textContent = 'Loading the rhyme engine…';
  else { const w = (text.match(/\S+/g) || []).length; m.textContent = `${w} ${w === 1 ? 'word' : 'words'}`; }
  rhythmRender(); syncScroll();
}
// ---------- hover: who a rhyme belongs with ----------
let hovKey = null, hovRaf = 0, hovPt = null;
function hideTip() {
  $('tip').hidden = true;
  if (hovKey !== null) { hovKey = null; $('back').classList.remove('hv'); $('back').querySelectorAll('mark.on').forEach((m) => m.classList.remove('on')); }
}
function markAt(x, y) {
  for (const m of $('back').querySelectorAll('mark[data-f]')) for (const r of m.getClientRects()) if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top && y <= r.bottom) return { m, r };
  return null;
}
function hoverAt(x, y) {
  if (!analysis) return hideTip();
  const hit = markAt(x, y); if (!hit) return hideTip();
  const f = +hit.m.dataset.f, s = +hit.m.dataset.s, key = f + ':' + s;
  const text = $('body').value, tip = $('tip');
  if (hovKey !== key) {
    hovKey = key;
    const hs = analysis.highlights.filter((h) => h.family === f && !h.near);
    const seen = new Set(), chips = [];
    for (const h of hs) {
      const t = text.slice(h.start, h.end).replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '');
      if (!t || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase()); chips.push({ t, cur: h.start === s, h });
    }
    let shown = chips.slice(0, 10); const ci = chips.findIndex((c) => c.cur);
    if (ci >= 10) shown[9] = chips[ci];
    const dark = isDark(), extra = Math.max(0, chips.length - 10);
    tip.innerHTML = `<b>${chips.length === 1 ? '1 word' : chips.length + ' words rhyme'}</b><div class="chips">` +
      shown.map((c) => `<span class="chip${c.cur ? ' cur' : ''}" style="background:${Palette.fill(c.h.color, c.h.strength, dark)}">${esc(c.t)}</span>`).join('') + '</div>' +
      (extra ? `<small>and ${extra} more</small>` : '');
    $('back').classList.add('hv');
    $('back').querySelectorAll('mark[data-f]').forEach((m) => m.classList.toggle('on', +m.dataset.f === f));
  }
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  const left = Math.max(8, Math.min(hit.r.left, innerWidth - w - 8));
  let top = hit.r.top - h - 8; if (top < 8) top = hit.r.bottom + 8;
  tip.style.left = left + 'px'; tip.style.top = top + 'px';
}
function onHover(e) {
  hovPt = e; if (hovRaf) return;
  hovRaf = requestAnimationFrame(() => { hovRaf = 0; hoverAt(hovPt.clientX, hovPt.clientY); });
}
// ---------- rhythm panel ----------
const RH = { ctx: null, timer: null, beat: 0, next: 0, taps: [], on: false };
const rh = () => ({ bpm: Rhythm.clampBpm(settings.bpm || 90), beats: +(settings.beats || 4), spb: +(settings.spb || 3) });
function rhythmRender() {
  if ($('rhythm').hidden) return;
  const { bpm, beats, spb } = rh(), L = $('rLines');
  $('rNote').textContent = `One bar is ${Rhythm.barSeconds(bpm, beats).toFixed(1)} s at ${bpm} BPM, room for about ${beats * spb} syllables.`;
  if (!analysis || !analysis.rhythm) { L.innerHTML = '<p class="note" style="padding:8px">Turn on highlighting for a rhyme note and write a few lines.</p>'; return; }
  let html = '';
  for (const line of analysis.lines) {
    if (line.kind !== 'lyric') continue;
    const sy = analysis.rhythm[line.index] || [], n = Rhythm.count(sy), b = Rhythm.bars(n, beats, spb);
    html += `<div class="rrow${b > 1.15 ? ' over' : ''}" title="${b.toFixed(2)} bars"><span class="n">${n}</span><span class="d">${esc(Rhythm.dots(sy))}</span><span class="b"><u style="width:${Math.min(100, b * 100)}%"></u></span></div>`;
  }
  L.innerHTML = html || '<p class="note" style="padding:8px">Nothing to show yet.</p>';
}
function pulseDots() { const beats = rh().beats; $('rPulse').innerHTML = Array.from({ length: beats }, (_, i) => `<i class="${i === 0 ? 'first' : ''}"></i>`).join(''); }
function click(t, accent) {
  const o = RH.ctx.createOscillator(), g = RH.ctx.createGain(); o.frequency.value = accent ? 1500 : 1000; o.connect(g); g.connect(RH.ctx.destination);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06); o.start(t); o.stop(t + 0.08);
}
function metronomeStart() {
  RH.ctx = RH.ctx || new (window.AudioContext || window.webkitAudioContext)(); RH.ctx.resume();
  RH.on = true; RH.beat = 0; RH.next = RH.ctx.currentTime + 0.06; $('rPlay').textContent = 'Stop';
  const tick = () => {
    const { bpm, beats } = rh();
    while (RH.next < RH.ctx.currentTime + 0.12) {
      const i = RH.beat % beats, when = RH.next; click(when, i === 0);
      setTimeout(() => { document.querySelectorAll('#rPulse i').forEach((d, k) => d.classList.toggle('on', k === i)); }, Math.max(0, (when - RH.ctx.currentTime) * 1000));
      RH.next += 60 / bpm; RH.beat++;
    }
  };
  tick(); RH.timer = setInterval(tick, 25);
}
function metronomeStop() { RH.on = false; clearInterval(RH.timer); $('rPlay').textContent = 'Start'; document.querySelectorAll('#rPulse i').forEach((d) => d.classList.remove('on')); }
function rhythmInit() {
  $('rBpm').value = rh().bpm; $('rBeats').value = rh().beats; $('rSpb').value = rh().spb; pulseDots();
  $('rhythmBtn').onclick = () => { const h = !$('rhythm').hidden; $('rhythm').hidden = h; $('rhythmBtn').setAttribute('aria-pressed', String(!h)); if (h) metronomeStop(); else { pulseDots(); rhythmRender(); } };
  $('rClose').onclick = () => { $('rhythm').hidden = true; $('rhythmBtn').setAttribute('aria-pressed', 'false'); metronomeStop(); };
  $('rBpm').onchange = () => { settings.bpm = Rhythm.clampBpm($('rBpm').value); $('rBpm').value = settings.bpm; saveSettings(); rhythmRender(); };
  $('rBeats').onchange = () => { settings.beats = +$('rBeats').value; saveSettings(); pulseDots(); rhythmRender(); };
  $('rSpb').onchange = () => { settings.spb = +$('rSpb').value; saveSettings(); rhythmRender(); };
  $('rPlay').onclick = () => (RH.on ? metronomeStop() : metronomeStart());
  $('rTap').onclick = () => { RH.taps.push(performance.now()); const b = Rhythm.tapTempo(RH.taps); if (b) { settings.bpm = Rhythm.clampBpm(b); $('rBpm').value = settings.bpm; saveSettings(); rhythmRender(); } };
}
// The textarea grows to fit its text and the .ed box scrolls, so the color layers move natively with it.
function fit() { $('edin').style.minHeight = $('ed').clientHeight + 'px'; }
function syncScroll() { fit(); }
const renderSoon = () => { clearTimeout(renderTimer); renderTimer = setTimeout(render, 60); };

// ---------- menus & dialogs ----------
function showMenu(anchor, items) {
  const m = $('moreMenu'); m.innerHTML = '';
  for (const it of items) {
    if (it === '-') { m.appendChild(document.createElement('hr')); continue; }
    const b = document.createElement('button'); b.textContent = it.label; if (it.danger) b.className = 'danger';
    b.onclick = () => { m.hidden = true; it.run(); }; m.appendChild(b);
  }
  m.hidden = false; const r = anchor.getBoundingClientRect();
  m.style.top = Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 8) + 'px'; m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8)) + 'px';
}
document.addEventListener('mousedown', (e) => { const m = $('moreMenu'); if (!m.hidden && !m.contains(e.target) && e.target.id !== 'moreBtn') m.hidden = true; });
function dialog(title, build) { $('dlgTitle').textContent = title; const b = $('dlgBody'); b.innerHTML = ''; build(b); const d = $('dlg'); if (!d.open) d.showModal(); }
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2600); }
// In the Windows app a Save dialog takes the place of a download. Resolves false if the person cancels.
async function download(name, data, type, quiet) {
  if (NATIVE) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
    const ok = await TAURI.core.invoke('save_file', { name, bytes: Array.from(bytes) }).catch(() => { toast('Could not save the file'); return false; });
    if (ok && !quiet) toast('Saved'); return ok;
  }
  browserDownload(name, data, type); return true;
}
function browserDownload(name, data, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }

function settingsDialog() {
  dialog('Settings', (b) => {
    const rng = (label, key, min, max, step, fmt = (v) => v) => `<div class="row"><label>${label}</label><input type="range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${settings[key]}"><span class="val" id="v-${key}">${fmt(settings[key])}</span></div>`;
    b.innerHTML = `<div class="hdr">Rhyme detection</div>
      <div class="row"><label>Sensitivity</label><select data-k="sensitivity">${['strict', 'balanced', 'loose'].map((s) => `<option value="${s}" ${settings.sensitivity === s ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select></div>
      <div class="row"><label>Near rhymes (slant)</label><input type="checkbox" data-k="slant" ${settings.slant ? 'checked' : ''}></div>
      <div class="row"><label>Rhymes across words</label><input type="checkbox" data-k="multiWord" ${settings.multiWord ? 'checked' : ''}></div>
      <div class="note">Strict only colors clean rhymes. Loose also catches near rhymes and looser sound-alikes.</div>
      <div class="hdr">Appearance</div><div class="themes">${Object.entries(Themes).map(([k, t]) => `<button data-theme="${k}" aria-pressed="${settings.theme === k}"><i style="background:${t.page(t.scheme === 'dark')}"><b style="background:${t.accent}"></b></i>${t.label}</button>`).join('')}</div>
      <div class="hdr">Writing</div>
      <div class="row"><label>Font</label><select data-k="font">${FONTS.map((f) => `<option value="${f[0]}" ${settings.font === f[0] ? 'selected' : ''}>${f[1]}</option>`).join('')}</select></div>
      <div class="row"><label>Highlights</label><select data-k="hl">${[['soft', 'Soft fill'], ['underline', 'Underline'], ['bold', 'Bold fill']].map((o) => `<option value="${o[0]}" ${settings.hl === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></div>
      ${rng('Text size', 'size', 14, 32, 1)}${rng('Line spacing', 'lineSpacing', 1.1, 2.0, 0.05, (v) => (+v).toFixed(2))}${rng('Page width', 'pageWidth', 480, 1000, 20)}
      <div class="hdr">Your notes</div>${NATIVE ? `<div class="row"><label>Notes folder</label><span class="val" id="rootPath"></span></div>
      <div class="row"><label></label><span><button id="openRoot" class="link">Open folder</button><button id="pickRoot" class="link">Change folder…</button></span></div>
      <div class="note">Each note is a plain text file in this folder, so any app can open it, and OneDrive or Dropbox can sync it. Changing the folder moves nothing: Scheme reads the notes in the new folder.</div>`
      : '<div class="note">Everything is stored in this browser on this device. Back up often: use Back up all notes in the sidebar. A backup is one zip of plain text files. Locked notes are left out.</div>'}
      <div class="hdr">About</div><div class="note">${NATIVE ? 'Scheme for Windows · version <span id="appVer"></span>' : 'Scheme for the web · version 0.1'}<br>Pronunciations come from the CMU Pronouncing Dictionary, © Carnegie Mellon University. Literata, Inter, JetBrains Mono and Courier Prime are open fonts under the SIL Open Font License.</div>`;
    b.oninput = b.onchange = (e) => {
      const k = e.target.dataset.k; if (!k) return;
      const v = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' ? +e.target.value : e.target.value;
      settings[k] = v; const out = $('v-' + k); if (out) out.textContent = k === 'lineSpacing' ? v.toFixed(2) : v; saveSettings(); applyTheme(); render();
    };
    if (NATIVE) { Store.root().then((r) => { $('rootPath').textContent = r; }); TAURI.app.getVersion().then((v) => { $('appVer').textContent = v; }).catch(() => {}); }
    b.onclick = (e) => {
      if (e.target.id === 'openRoot') { TAURI.core.invoke('open_notes_root').catch(() => toast('Could not open the folder')); return; }
      if (e.target.id === 'pickRoot') { changeNotesFolder(); return; }
      const t = e.target.closest('[data-theme]'); if (!t) return; settings.theme = t.dataset.theme; saveSettings(); applyTheme(); render(); b.querySelectorAll('[data-theme]').forEach((x) => x.setAttribute('aria-pressed', x === t)); };
  });
}
async function historyDialog() {
  if (!current) return; const n = current; await recordHistory(n, true); const vs = await Store.versions(n.uid);
  dialog('History', (b) => {
    if (!vs.length) { b.innerHTML = '<p class="note">No earlier drafts yet. Drafts are saved automatically as you write.</p>'; return; }
    b.innerHTML = vs.map((v, i) => { const d = VersionPolicy.lineDiff((vs[i + 1] || { body: '' }).body, v.body);
      return `<div class="vrow" data-i="${i}"><div><b>${new Date(v.date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</b><small>${esc((v.body.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('[') && !l.startsWith('#'))) || '(empty)')}</small></div>${d.isEmpty ? '' : `<span class="diff">+${d.added}  −${d.removed}</span>`}</div>`; }).join('');
    b.onclick = (e) => { const r = e.target.closest('.vrow'); if (!r) return; const v = vs[+r.dataset.i];
      b.innerHTML = `<div class="vtext">${esc(v.body)}</div><button class="primary" id="restore">Restore this draft</button><p class="note">Your current text is saved to history first.</p>`;
      $('restore').onclick = async () => { await recordHistory(n, true); n.title = v.title; n.body = v.body; n.updatedAt = Date.now(); await Store.putNote(n); $('dlg').close(); if (current === n) { $('title').value = n.title; $('body').value = n.body; render(); } renderList(); toast('Draft restored'); }; };
  });
}
function flowDialog() {
  dialog('Flow and scheme', (b) => {
    if (!analysis) { b.innerHTML = '<p class="note">Turn on highlighting for a rhyme note and write a few lines first.</p>'; return; }
    const sc = analysis.scheme, dark = isDark(); let html = '';
    if (sc.text) html += `${sc.formName ? `<div class="flowform">${esc(sc.formName)}</div>` : ''}<div class="flowscheme">${esc(sc.text)}</div><div class="note">End-of-line rhymes: matching letters rhyme.</div><div style="height:12px"></div>`;
    for (const line of analysis.lines) {
      if (line.kind !== 'lyric') { html += '<div style="height:8px"></div>'; continue; }
      const blocks = analysis.highlights.filter((h) => h.start >= line.start && h.start < line.end).map((h) => `<i style="background:${h.near ? (dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.10)') : Palette.fill(h.color, Math.max(h.strength, 0.5), dark)}"></i>`).join('');
      html += `<div class="flowrow"><span class="l">${esc(sc.letters.get(line.index) || '')}</span>${blocks}</div>`;
    }
    b.innerHTML = html || '<p class="note">Nothing to show yet. Write a few lines first.</p>';
  });
}
function organizeDialog() {
  if (!current) return; const n = current;
  dialog('Organize', (b) => {
    const folders = [...new Set(notes.map((x) => x.folder).filter(Boolean))];
    b.innerHTML = `<div class="row"><label>Folder</label><input type="text" id="orgFolder" list="folders" value="${esc(n.folder || '')}" placeholder="No folder"><datalist id="folders">${folders.map((f) => `<option value="${esc(f)}">`).join('')}</datalist></div>
      <div class="row"><label>Tags</label><input type="text" id="orgTags" value="${esc((n.tags || []).join(', '))}" placeholder="comma separated"></div><div class="note">Tags are lowercase with no spaces. Folders are one level deep.</div>`;
    // Tags save as you type; the folder saves once you leave the box, so the note's file moves once, not per letter.
    const save = () => { n.folder = TextExport.fileName($('orgFolder').value, ''); n.tags = Tags.parse($('orgTags').value); n.updatedAt = Date.now(); Store.putNote(n).catch(saveFailed); renderFilter(); renderList(); };
    b.oninput = (e) => { if (e.target.id === 'orgTags') save(); }; b.onchange = (e) => { if (e.target.id === 'orgFolder') save(); };
  });
}
function printNote() {
  if (!current) return; const text = $('body').value, a = analyze(text);
  $('printArea').innerHTML = `${current.title.trim() ? `<h1>${esc(current.title)}</h1>` : ''}<pre>${marks(text, a, false, 'soft')}</pre><p>Made with Scheme</p>`;
  setTimeout(() => print(), 50);
}
function exportText(kind) {
  if (!current) return; const n = current, name = TextExport.fileName(n.title);
  if (kind === 'md') download(name + '.md', TextExport.markdown(n.title, n.body, n.kind === 'song'), 'text/markdown'); else download(name + '.txt', TextExport.plain(n.title, n.body), 'text/plain');
}
async function backup() {
  const data = NotebookBackup.archive(notes.map((n) => ({ title: n.title, body: n.body, folder: n.folder, updatedAt: n.updatedAt, isLocked: false })));
  if (!(await download('Scheme backup ' + new Date().toISOString().slice(0, 10) + '.zip', data, 'application/zip', true))) return;
  settings.lastBackup = Date.now(); saveSettings(); showBackupInfo(); toast(NATIVE ? 'Backup saved' : 'Backup saved to your downloads');
}
// Windows app: save what's open, switch folders, and start again from the new folder's notes.
async function saveOpenNote() { if (current && unsaved) { clearTimeout(saveTimer); unsaved = false; current.title = $('title').value; current.body = $('body').value; try { await Store.putNote(current); } catch (e) { saveFailed(); } } }
async function changeNotesFolder() {
  await saveOpenNote(); if (current) await recordHistory(current, true);
  const picked = await TAURI.core.invoke('pick_notes_root').catch(() => null);
  if (picked) { leaving = true; location.reload(); }
}
// Windows app: pick up notes added, edited or deleted in the folder while Scheme was in the background.
async function refreshFromDisk() {
  await saveOpenNote();
  const r = await Store.rescan(); if (!r.added && !r.changed && !r.removed) return;
  const openId = current && current.uid; notes = await Store.allNotes();
  current = notes.find((n) => n.uid === openId) || null;
  if (current) {
    if ($('title').value !== current.title) $('title').value = current.title;
    if ($('body').value !== current.body) { $('body').value = current.body; fit(); render(); }
  } else { const first = visible()[0]; await open(first ? first.uid : null); }
  renderFilter(); renderList();
}
function showBackupInfo() { $('lastBackup').textContent = settings.lastBackup ? 'Last backup: ' + new Date(settings.lastBackup).toLocaleDateString() : 'Not backed up yet'; }
async function importFiles(files) {
  let added = 0;
  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (!/\.(txt|md)$/.test(lower)) continue;
    const { title, body } = NotebookBackup.importedNote(f.name, await f.text());
    const n = { uid: uid(), title, body, isPinned: false, createdAt: Date.now(), updatedAt: Date.now(), kind: 'note', folder: '', tags: [] };
    notes.unshift(n); await Store.putNote(n); added++;
  }
  renderFilter(); renderList(); toast(added === 1 ? 'Imported 1 note' : `Imported ${added} notes`);
}

// ---------- wiring ----------
function noteMenu(anchor) {
  if (!current) return; const n = current;
  showMenu(anchor, [
    { label: 'Organize…', run: organizeDialog }, { label: 'Version history…', run: historyDialog },
    ...Object.entries(KINDS).filter(([k]) => k !== n.kind).map(([k, l]) => ({ label: 'Change to ' + l.toLowerCase(), run: () => { n.kind = k; Store.putNote(n); render(); } })),
    { label: n.isPinned ? 'Unpin' : 'Pin', run: () => { n.isPinned = !n.isPinned; Store.putNote(n); renderList(); } }, '-',
    { label: 'Flow and scheme…', run: () => { render(); flowDialog(); } }, '-',
    { label: 'Download as text (.txt)', run: () => exportText('txt') }, { label: 'Download as Markdown (.md)', run: () => exportText('md') },
    { label: 'Print or save as PDF with rhyme colors…', run: printNote }, '-',
    { label: 'Delete this note', danger: true, run: async () => { if (!confirm('Delete this note and its history? This cannot be undone.')) return; const id = n.uid; notes = notes.filter((x) => x.uid !== id); current = null; await Store.deleteNote(id); await open(null); renderFilter(); renderList(); } },
  ]);
}
function init() {
  rhythmInit();
  { // In the browser on a Mac or Windows PC, mention the free app for that computer once, until dismissed.
    const g = $('getapp'), ua = navigator.userAgent, dismissed = settings.appNote === false || settings.macNote === false;
    const mac = /Macintosh|Mac OS X/.test(ua) && !(navigator.maxTouchPoints > 1), win = /Windows NT/.test(ua);
    if (win) g.querySelector('span').innerHTML = 'Like it? There\'s also a free Windows app. <a href="https://github.com/ematille/scheme-site/releases/latest/download/Scheme-windows-setup.exe" rel="noopener">Get it for Windows</a>';
    if (!NATIVE && !dismissed && (mac || win)) g.hidden = false;
    $('getappX').onclick = () => { g.hidden = true; settings.appNote = false; saveSettings(); }; }
  $('modeSeg').innerHTML = MODES.map(([k, l]) => `<button data-m="${k}" aria-pressed="${settings.display === k}">${l}</button>`).join('');
  $('modeSeg').onclick = (e) => { const b = e.target.closest('[data-m]'); if (!b) return; settings.display = b.dataset.m; saveSettings(); $('modeSeg').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b)); render(); };
  $('newBtn').onclick = (e) => showMenu(e.currentTarget, Object.entries(KINDS).map(([k, l]) => ({ label: 'New ' + l.toLowerCase(), run: () => newNote(k) })));
  $('emptyNew').onclick = () => newNote('song'); $('setBtn').onclick = settingsDialog;
  $('moreBtn').onclick = (e) => noteMenu(e.currentTarget); $('flowBtn').onclick = () => { render(); flowDialog(); };
  $('menuBtn').onclick = () => $('side').classList.toggle('open');
  $('search').oninput = (e) => { query = e.target.value; renderList(); }; $('filter').onchange = (e) => { filter = e.target.value; renderList(); };
  $('list').onclick = (e) => { const li = e.target.closest('li[data-id]'); if (li) open(li.dataset.id); };
  $('title').oninput = touch; $('body').oninput = () => { touch(); renderSoon(); }; new ResizeObserver(() => fit()).observe($('ed')); $('body').addEventListener('mousemove', onHover); $('body').addEventListener('mouseleave', hideTip); $('ed').addEventListener('scroll', hideTip, { passive: true }); $('body').addEventListener('keydown', hideTip);
  $('backupBtn').onclick = backup; $('importBtn').onclick = () => $('fileIn').click();
  $('fileIn').onchange = (e) => { importFiles([...e.target.files]); e.target.value = ''; };
  addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n' && !e.shiftKey) { e.preventDefault(); newNote('song'); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newNote('note'); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'j') { e.preventDefault(); newNote('journal'); }
  });
  if (NATIVE) addEventListener('focus', () => { refreshFromDisk().catch(() => {}); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && current && !leaving) { Store.putNote(current).catch(saveFailed); recordHistory(current, true); } });
  addEventListener('beforeunload', () => { if (current && !leaving) Store.putNote(current).catch(() => {}); });
  addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files.length) importFiles([...e.dataTransfer.files]); });
  applyTheme(); showBackupInfo();
}
// Windows app: a few seconds after launch, offer a newer version if GitHub has one. Quiet when offline.
function offerUpdate() {
  TAURI.core.invoke('check_update').then((version) => {
    if (!version) return;
    const bar = document.createElement('div'); bar.className = 'updatebar'; bar.setAttribute('role', 'status');
    bar.innerHTML = `<span>Scheme ${esc(version)} is ready.</span><button>Restart to update</button>`;
    bar.querySelector('button').onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = 'Updating…';
      await saveOpenNote(); leaving = true;
      TAURI.core.invoke('install_update').catch(() => { leaving = false; bar.remove(); toast('The update could not be installed'); });
    };
    document.body.appendChild(bar);
  }).catch(() => {});
}
async function boot() {
  init();
  notes = await Store.allNotes();
  if (!notes.length) {
    const n = { uid: uid(), title: '', body: '', isPinned: false, createdAt: Date.now(), updatedAt: Date.now(), kind: 'song', folder: '', tags: [] };
    notes = [n]; await Store.putNote(n);
  }
  renderFilter(); renderList(); await open(visible()[0].uid);
  document.body.classList.remove('loading');
  try { const [d, x] = await Promise.all([fetch('../cmudict.bin').then((r) => r.arrayBuffer()), fetch('../extras.json').then((r) => r.json())]); engine = SchemeEngine.makeEngine(d, x); render(); } catch (e) { $('meta').textContent = 'The rhyme engine could not load.'; }
  if (!NATIVE && 'serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.storage && navigator.storage.persist && navigator.storage.persist();
  if (NATIVE) setTimeout(offerUpdate, 5000);
}
boot();
})();
