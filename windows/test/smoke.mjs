// Smoke test for Scheme on Windows, run in Chromium: the app with a fake Tauri bridge stores notes as files,
// and the browser version, without the bridge, still uses its own storage. Run: node windows/build-web.mjs && node windows/test/smoke.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (req, res) => {
  try { const p = join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname)); const b = await readFile(p); res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
}).listen(0);
const url = `http://127.0.0.1:${server.address().port}/app/index.html`;

// Stands in for the Tauri commands in windows/src-tauri/src/main.rs, on an in-page, case-insensitive file map.
const bridge = () => {
  const files = new Map(); let clock = 1000; const k = (p) => p.toLowerCase();
  const put = (p, text) => { const f = files.get(k(p)); files.set(k(p), { path: f ? f.path : p, text, mtime: ++clock }); return clock; };
  put('Hello.txt', 'cat\nhat');
  window.__calls = [];
  window.__touch = (p, text) => put(p, text);
  window.__files = () => Object.fromEntries([...files.values()].map((f) => [f.path, f.text]));
  const cmds = {
    fs_list: () => [...files.values()].filter((f) => /\.(txt|md)$/i.test(f.path) && !f.path.split('/').some((s) => s.startsWith('.'))).map((f) => ({ path: f.path, mtime: f.mtime })),
    fs_read: ({ path }) => (files.get(k(path)) || { text: null }).text,
    fs_write: ({ path, text }) => { if (window.__failWrites && !path.startsWith('.')) throw 'The process cannot access the file'; return put(path, text); },
    fs_rename: ({ from, to }) => { const f = files.get(k(from)); if (!f) throw 'missing'; if (files.has(k(to)) && k(to) !== k(from)) throw 'taken'; files.delete(k(from)); files.set(k(to), { path: to, text: f.text, mtime: ++clock }); return clock; },
    fs_remove: ({ path }) => { files.delete(k(path)); },
    notes_root: () => 'C:\\Users\\me\\Documents\\Scheme',
    open_notes_root: () => null, pick_notes_root: () => null, save_file: () => true,
    check_update: () => '0.4.0', install_update: () => null,
  };
  window.__TAURI__ = {
    core: { invoke: async (cmd, args) => { window.__calls.push(cmd); if (!cmds[cmd]) throw 'unknown command ' + cmd; return cmds[cmd](args || {}); } },
    app: { getVersion: async () => '0.3.1' },
    window: { getCurrentWindow: () => ({ setTheme: async () => {} }) },
  };
};

const browser = await chromium.launch();
try {
  // The Windows app
  let ctx = await browser.newContext(), page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await ctx.addInitScript(bridge);
  await page.goto(url); await page.waitForSelector('#list li[data-id]');
  assert.match(await page.textContent('#list'), /Hello/, 'the file in the folder is listed');
  await page.click('#body'); await page.keyboard.press('Control+End'); await page.keyboard.type('\nbat'); await page.waitForTimeout(1200);
  assert.match((await page.evaluate(() => window.__files()))['Hello.txt'], /bat$/, 'typing reaches the file');
  await page.fill('#title', 'World'); await page.waitForTimeout(1200);
  const visible = Object.keys(await page.evaluate(() => window.__files())).filter((p) => !p.startsWith('.'));
  assert.deepStrictEqual(visible, ['World.txt'], 'renaming the title renames the file');
  await page.evaluate(() => { window.__touch('World.txt', 'edited\r\nin notepad'); window.dispatchEvent(new Event('focus')); }); await page.waitForTimeout(500);
  assert.strictEqual(await page.inputValue('#body'), 'edited\nin notepad', 'an outside edit shows up on focus');
  await page.evaluate(() => { window.__touch('Fresh.txt', 'new file'); window.dispatchEvent(new Event('focus')); }); await page.waitForTimeout(500);
  assert.match(await page.textContent('#list'), /Fresh/, 'a file added outside shows up on focus');
  await page.evaluate(() => { window.__failWrites = true; }); await page.click('#body'); await page.keyboard.press('Control+End'); await page.keyboard.type(' lost?'); await page.waitForTimeout(900);
  assert.match(await page.textContent('#toast'), /couldn't be saved/i, 'a failed save is reported');
  await page.evaluate(() => { window.__failWrites = false; }); await page.keyboard.type('!'); await page.waitForTimeout(900);
  assert.match((await page.evaluate(() => window.__files()))['World.txt'], /lost\?!$/, 'the next save catches up');
  await page.click('#moreBtn'); await page.getByText('Organize…').click();
  const renamesBefore = (await page.evaluate(() => window.__calls)).filter((c) => c === 'fs_rename').length;
  await page.click('#orgFolder'); await page.keyboard.type('Album', { delay: 80 }); await page.keyboard.press('Tab'); await page.waitForTimeout(300);
  const renames = (await page.evaluate(() => window.__calls)).filter((c) => c === 'fs_rename').length - renamesBefore;
  assert.strictEqual(renames, 1, 'typing a folder name moves the file once');
  assert.ok((await page.evaluate(() => window.__files()))['Album/World.txt'] !== undefined, 'the note is in its folder');
  await page.keyboard.press('Escape');
  await page.click('#setBtn'); assert.match(await page.textContent('#dlgBody'), /Documents\\Scheme/, 'settings show the notes folder');
  assert.match(await page.textContent('#dlgBody'), /Scheme for Windows/, 'about names the Windows app');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.updatebar', { timeout: 8000 });
  assert.match(await page.textContent('.updatebar'), /Scheme 0\.4\.0 is ready/, 'a waiting update is offered');
  await page.click('.updatebar button'); await page.waitForTimeout(200);
  assert.ok((await page.evaluate(() => window.__calls)).includes('install_update'), 'restart installs the update');
  assert.deepStrictEqual(errors, [], 'no errors in the app');
  await ctx.close();

  // The browser version
  ctx = await browser.newContext(); page = await ctx.newPage();
  await page.goto(url); await page.waitForSelector('#list li[data-id]');
  assert.strictEqual(await page.evaluate(() => typeof window.__TAURI__), 'undefined');
  await page.fill('#title', 'Kept'); await page.waitForTimeout(900); await page.reload(); await page.waitForSelector('#list li[data-id]');
  assert.match(await page.textContent('#list'), /Kept/, 'browser notes survive a reload');
  await page.click('#setBtn'); assert.match(await page.textContent('#dlgBody'), /stored in this browser/, 'browser settings unchanged');
  await ctx.close();
  console.log('smoke tests passed');
} finally { await browser.close(); server.close(); }
