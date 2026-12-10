// Notes as plain text files for the Windows app. Runs filestore.js against an in-memory file system.
const assert = require('assert');
const { makeMemFs } = require('./memfs.js');
const { create } = require('../filestore.js');
const mk = (uid, title, body, extra = {}) => Object.assign({ uid, title, body, isPinned: false, createdAt: 1, updatedAt: 2, kind: 'song', folder: '', tags: [] }, extra);
const meta = async (fs) => JSON.parse(await fs.read('.scheme/notes.json'));
const cases = {
  async create() {
    const fs = makeMemFs(), s = create(fs);
    await s.putNote(mk('a', 'Intro', 'one'));
    assert.strictEqual(fs.files()['Intro.txt'], 'one');
    assert.strictEqual((await meta(fs)).notes.a.path, 'Intro.txt');
  },
  async renameTitle() {
    const fs = makeMemFs(), s = create(fs), n = mk('a', 'Intro', 'one');
    await s.putNote(n); n.title = 'Verse'; await s.putNote(n);
    assert.deepStrictEqual(Object.keys(fs.files()).filter((p) => !p.startsWith('.')), ['Verse.txt']);
  },
  async moveFolder() {
    const fs = makeMemFs(), s = create(fs), n = mk('a', 'Verse', 'one');
    await s.putNote(n); n.folder = 'Album 1'; await s.putNote(n);
    assert.deepStrictEqual(Object.keys(fs.files()).filter((p) => !p.startsWith('.')), ['Album 1/Verse.txt']);
  },
  async clashes() {
    const fs = makeMemFs(), s = create(fs);
    for (const [i, t] of ['Intro', 'intro', 'a/b', 'a b', ''].entries()) await s.putNote(mk('n' + i, t, 'x' + i));
    const m = (await meta(fs)).notes;
    assert.deepStrictEqual(['n0', 'n1', 'n2', 'n3', 'n4'].map((u) => m[u].path), ['Intro.txt', 'intro 2.txt', 'a b.txt', 'a b 2.txt', 'Untitled.txt']);
  },
  async metadataRoundTrip() {
    const fs = makeMemFs(), s = create(fs);
    await s.putNote(mk('a', 'a/b', 'body', { tags: ['x'], isPinned: true, kind: 'journal', folder: 'F' }));
    const back = await create(fs).allNotes();
    assert.deepStrictEqual(back, [mk('a', 'a/b', 'body', { tags: ['x'], isPinned: true, kind: 'journal', folder: 'F' })]);
  },
  async externalAdd() {
    const fs = makeMemFs(), s = create(fs); await s.allNotes();
    fs.touch('New idea.md', 'line');
    assert.deepStrictEqual(await s.rescan(), { added: 1, changed: 0, removed: 0 });
    const n = (await s.allNotes()).find((x) => x.title === 'New idea');
    assert.ok(n); assert.strictEqual(n.kind, 'note'); assert.strictEqual(n.body, 'line');
  },
  async externalEdit() {
    const fs = makeMemFs(), s = create(fs);
    await s.putNote(mk('a', 'Verse', 'old'));
    fs.touch('Verse.txt', '\uFEFFa\r\nb');
    assert.deepStrictEqual(await s.rescan(), { added: 0, changed: 1, removed: 0 });
    assert.strictEqual((await s.allNotes())[0].body, 'a\nb');
    assert.strictEqual((await s.versions('a'))[0].body, 'old');
  },
  async externalDelete() {
    const fs = makeMemFs(), s = create(fs);
    await s.putNote(mk('a', 'Verse', 'old')); await s.addVersion({ uid: 'a', title: 'Verse', body: 'old', date: 5 });
    fs.del('Verse.txt');
    assert.deepStrictEqual(await s.rescan(), { added: 0, changed: 0, removed: 1 });
    assert.deepStrictEqual(await s.allNotes(), []);
    assert.ok(fs.files()['.scheme/history/a.json']);
  },
  async noFalseChange() {
    const fs = makeMemFs(), s = create(fs);
    await s.putNote(mk('a', 'Verse', 'old'));
    assert.deepStrictEqual(await s.rescan(), { added: 0, changed: 0, removed: 0 });
  },
  async serialized() {
    const fs = makeMemFs(), s = create(fs), ps = [];
    for (let i = 0; i < 20; i++) ps.push(s.putNote(mk('a', i % 2 ? 'X' : 'Y', 'b' + i)));
    ps.push(s.putNote(mk('a', 'Z', 'final'))); await Promise.all(ps);
    const visible = Object.entries(fs.files()).filter(([p]) => !p.startsWith('.'));
    assert.deepStrictEqual(visible, [['Z.txt', 'final']]);
  },
  async takenTarget() {
    const fs = makeMemFs(), s = create(fs), n = mk('a', 'Verse', 'mine');
    await s.putNote(n); fs.touch('Chorus.txt', 'theirs');
    n.title = 'Chorus'; await s.putNote(n);
    assert.strictEqual((await meta(fs)).notes.a.path, 'Chorus 2.txt');
    assert.strictEqual(fs.files()['Chorus.txt'], 'theirs'); assert.strictEqual(fs.files()['Chorus 2.txt'], 'mine');
  },
  async history() {
    const fs = makeMemFs(), s = create(fs);
    await s.putNote(mk('a', 'Verse', 'v'));
    for (const d of [1, 2, 3]) await s.addVersion({ uid: 'a', title: 'Verse', body: 'v' + d, date: d });
    assert.deepStrictEqual((await s.versions('a')).map((v) => v.id), ['a#3', 'a#2', 'a#1']);
    await s.deleteVersions(['a#2']);
    assert.deepStrictEqual((await s.versions('a')).map((v) => v.body), ['v3', 'v1']);
    await s.deleteNote('a');
    assert.deepStrictEqual(fs.files(), { '.scheme/notes.json': fs.files()['.scheme/notes.json'] });
    assert.deepStrictEqual((await meta(fs)).notes, {});
  },
  async awkwardNames() {
    const fs = makeMemFs(), s = create(fs);
    await s.putNote(mk('a', '...Baby One More Time', 'x'));
    await s.putNote(mk('b', 'Song', 'y', { folder: '.drafts' }));
    await s.putNote(mk('c', 'Song', 'z', { folder: 'Vol.' }));
    await s.putNote(mk('d', 'CON', 'w'));
    await s.putNote(mk('e', 'Ends with dot.', 'v', { folder: '...' }));
    const m = (await meta(fs)).notes;
    assert.deepStrictEqual(['a', 'b', 'c', 'd', 'e'].map((u) => m[u].path), ['Baby One More Time.txt', 'drafts/Song.txt', 'Vol/Song.txt', 'CON_.txt', 'Ends with dot.txt']);
    assert.deepStrictEqual(await s.rescan(), { added: 0, changed: 0, removed: 0 });
  },
  async writeFailsAfterRename() {
    const fs = makeMemFs(), s = create(fs), n = mk('a', 'A', 'one');
    await s.putNote(n);
    const write = fs.write; fs.write = async (p, t) => { if (!p.startsWith('.')) throw new Error('locked'); return write(p, t); };
    n.title = 'B'; n.body = 'two';
    await assert.rejects(s.putNote(n));
    fs.write = write; n.body = 'three'; await s.putNote(n);
    const visible = Object.entries(fs.files()).filter(([p]) => !p.startsWith('.'));
    assert.deepStrictEqual(visible, [['B.txt', 'three']]);
    assert.strictEqual((await s.allNotes()).length, 1);
  },
  async outsideChangeKeptBeforeOverwrite() {
    const fs = makeMemFs(), s = create(fs), n = mk('a', 'Verse', 'mine');
    await s.putNote(n);
    fs.touch('Verse.txt', 'synced from my other PC');
    n.body = 'mine!'; await s.putNote(n);
    assert.strictEqual(fs.files()['Verse.txt'], 'mine!');
    assert.strictEqual((await s.versions('a'))[0].body, 'synced from my other PC');
  },
};
(async () => {
  for (const [name, fn] of Object.entries(cases)) { try { await fn(); } catch (e) { console.error('FAIL ' + name); throw e; } }
  console.log('filestore tests passed');
})().catch((e) => { console.error(e.message); process.exit(1); });
