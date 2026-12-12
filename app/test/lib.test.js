// Mirrors RhymeKit's BackupTests, NotebookTests (TextExport, Tags, VersionPolicy) so both apps behave the same.
const assert = require('assert'); const L = require('../lib.js');
const { Zip, NotebookBackup: B, TextExport: T, Tags, VersionPolicy: V } = L; const enc = new TextEncoder(), dec = new TextDecoder();
const z = Zip.make([{ path: 'a.txt', data: enc.encode('hello'), date: 1700000000000 }, { path: 'Folder/b é.txt', data: enc.encode('world\n'), date: 1700000000000 }]);
const r = Zip.readEntries(z);
assert.deepStrictEqual(r.map((e) => e.path), ['a.txt', 'Folder/b é.txt']); assert.deepStrictEqual(r.map((e) => dec.decode(e.data)), ['hello', 'world\n']);
assert.strictEqual(Zip.crc32(enc.encode('123456789')), 0xCBF43926); assert.strictEqual(Zip.readEntries(Zip.make([])).length, 0);
const n = (title, body, folder = '', extra = {}) => Object.assign({ title, body, folder, updatedAt: Date.now() }, extra);
let f = B.files([n('Intro', 'one'), n('Intro', 'two'), n('a/b: c', 'x', 'Album 1'), n('', 'no title')]);
assert.deepStrictEqual(f.map((x) => x.path), ['Intro.txt', 'Intro 2.txt', 'Album 1/a b c.txt', 'Untitled.txt']); assert.strictEqual(f[0].text, 'Intro\n\none\n');
f = B.files([n('x', 'y', '../../etc')]); assert.ok(!f[0].path.includes('..') && !f[0].path.startsWith('/'));
assert.deepStrictEqual(B.importedNote('Intro.txt', 'Intro\n\nline one\nline two\n'), { title: 'Intro', body: 'line one\nline two' });
assert.deepStrictEqual(B.importedNote('ideas.md', 'first line\nsecond\n'), { title: 'ideas', body: 'first line\nsecond' });
const rt = B.files([n('My Note', 'a\n\nb')])[0]; assert.deepStrictEqual(B.importedNote(rt.path, rt.text), { title: 'My Note', body: 'a\n\nb' });
assert.strictEqual(B.files([n('open', 'x'), n('secret', 'y', '', { isLocked: true })]).length, 1);
assert.strictEqual(B.files([n('open', 'x'), n('secret', 'y', '', { isLocked: true })], true).length, 2);
assert.strictEqual(T.plain('  T ', '\n\nbody\n\n'), 'T\n\nbody\n');
assert.strictEqual(T.markdown('T', '[Verse 1]\n# note\nline', true), '# T\n\n\n## Verse 1\n> note\nline  \n');
assert.deepStrictEqual(Tags.parse('#Rap, hip hop;rap\n'), ['rap', 'hip-hop']);
assert.strictEqual(V.changedCharacters('hello world', 'hello brave world'), 6);
assert.strictEqual(V.shouldSnapshot(null, 'x', null, Date.now()), true); assert.strictEqual(V.shouldSnapshot('a', 'a b', 0, 1000), false);
assert.deepStrictEqual(V.lineDiff('a\nb', 'b\nc'), { added: 1, removed: 1, isEmpty: false });
console.log('lib tests passed');

// MovedNotice: shown once after the move from ematille.com/app to ematille.com/scheme/app
{ const M = L.MovedNotice;
  assert.strictEqual(M.shouldShow('?moved=1', false), true);
  assert.strictEqual(M.shouldShow('?moved=1', true), false);
  assert.strictEqual(M.shouldShow('', false), false);
  assert.strictEqual(M.shouldShow('?a=1&moved=1', false), true);
  assert.strictEqual(M.shouldShow('?moved=10', false), false);
  assert.strictEqual(M.stripParam('?moved=1'), '');
  assert.strictEqual(M.stripParam('?a=1&moved=1&b=2'), '?a=1&b=2'); }
