// Mirrors PairProbeTests.swift: each pair becomes two lines; it "links" when the end highlights share a family.
const fs = require('fs'), path = require('path');
const { makeEngine } = require('../engine.js');
const root = path.join(__dirname, '..');
const buf = fs.readFileSync(path.join(root, 'cmudict.bin'));
const eng = makeEngine(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), JSON.parse(fs.readFileSync(path.join(root, 'extras.json'))));
const items = fs.readFileSync(path.join(__dirname, 'pairs.txt'), 'utf8').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => {
  const kind = l[0]; const rest = l.slice(2).split('|').map(s => s.trim()); return rest.length === 2 ? { kind, a: rest[0], b: rest[1] } : null;
}).filter(Boolean);
const t0 = Date.now();
const stat = {}; const bad = []; let strongFalse = 0;
for (const it of items) {
  const text = it.a + '\n' + it.b;
  const r = eng.analyze(text);
  const aEnd = it.a.length, bStart = aEnd + 1;
  const first = r.highlights.filter(h => h.start < aEnd), second = r.highlights.filter(h => h.start >= bStart);
  let linked = false, strong = false;
  for (const x of first) for (const y of second) if (x.family === y.family && (x.family >= 0 || (x.near && y.near && false))) {}
  // near-miss pairs share an id in Swift; here a near pair is any two near highlights, one per line
  for (const x of first) for (const y of second) {
    if (!x.near && !y.near && x.family === y.family) { linked = true; strong = true; }
  }
  const nearOnly = !linked && first.some(h => h.near) && second.some(h => h.near);
  if (nearOnly) linked = true;
  const near = linked && !strong;
  const s = stat[it.kind] || (stat[it.kind] = { n: 0, linked: 0, near: 0 });
  s.n++; if (linked) s.linked++; if (near) s.near++;
  const shouldLink = 'PMS'.includes(it.kind);
  if (!shouldLink && linked && !near) strongFalse++;
  if (shouldLink !== linked) bad.push(`${shouldLink ? 'MISS' : 'FALSE'} ${it.kind} ${it.a} | ${it.b}${near ? ' (near only)' : ' (STRONG)'}`);
}
for (const k of Object.keys(stat).sort()) console.log(`PAIRS ${k}: ${stat[k].linked}/${stat[k].n} linked (${stat[k].near} only as near-miss)`);
bad.forEach(b => console.log('PAIRS ' + b));
console.log(`PAIRS strong false positives: ${strongFalse}/${stat.N.n}`);
console.log(`time ${Date.now() - t0} ms for ${items.length} pairs`);
