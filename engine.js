/* Scheme rhyme engine: a JavaScript port of RhymeKit, so the demo runs in the browser with nothing uploaded.
   Dictionary: CMU Pronouncing Dictionary (BSD-style licence, see cmudict-LICENSE.txt). */
(function (root) {
'use strict';

// ---------- phonemes ----------
const PH = 'AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH'.split(' ');
const P = {}; PH.forEach((p, i) => { P[p] = i; });
const VOWEL_SET = new Set('AA AE AH AO AW AY EH ER EY IH IY OW OY UH UW'.split(' ').map(x => P[x]));
const isVowel = (i) => VOWEL_SET.has(i);
const MANNER = {};
for (const [cls, list] of Object.entries({
  vowel: 'AA AE AH AO AW AY EH ER EY IH IY OW OY UH UW', stop: 'P T K B D G', nasal: 'M N NG',
  fricative: 'F V TH DH S Z SH ZH HH', affricate: 'CH JH', liquid: 'L R', glide: 'W Y' })) {
  list.split(' ').forEach(x => { MANNER[P[x]] = cls; });
}
const NONE = 0, PRIMARY = 1, SECONDARY = 2;
const stressed = (s) => s >= 1;
// A phone is {p, s}; s is -1 for consonants.
const mk = (p, s) => ({ p, s: isVowel(p) ? (s == null ? NONE : s) : -1 });
const phonesKey = (ph) => ph.map(x => x.p * 4 + x.s + 1).join(',');
const samePhones = (a, b) => a.length === b.length && phonesKey(a) === phonesKey(b);

function parseArpabet(text, penalty) {
  const phones = [];
  for (const raw of text.split(/[ \t]+/)) {
    if (!raw) continue;
    let sym = raw, s = null;
    const last = sym[sym.length - 1];
    if (last >= '0' && last <= '2') { s = +last; sym = sym.slice(0, -1); }
    if (!(sym in P)) continue;
    phones.push(mk(P[sym], s));
  }
  return { phones, penalty: penalty || 0 };
}

// ---------- dictionary ----------
function decodeDictionary(buf) {
  const b = new Uint8Array(buf);
  if (b[0] !== 0x43 || b[1] !== 0x4D || b[2] !== 0x55 || b[3] !== 0x42) throw new Error('bad dictionary');
  const u32 = (i) => b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24;
  const count = u32(8);
  const map = new Map();
  let i = 12;
  for (let n = 0; n < count; n++) {
    const wl = b[i++];
    let word = '';
    for (let k = 0; k < wl; k++) word += String.fromCharCode(b[i + k]);
    // words are UTF-8; CMUdict is ASCII apart from rare entries, decode properly if needed
    if (/[\x80-\xff]/.test(word)) word = new TextDecoder().decode(b.subarray(i, i + wl));
    i += wl;
    const vc = b[i++];
    const prons = [];
    for (let v = 0; v < vc; v++) {
      const pc = b[i++];
      const phones = new Array(pc);
      for (let k = 0; k < pc; k++) {
        const x = b[i++], p = x >> 2, code = x & 3;
        phones[k] = { p, s: code === 3 ? -1 : code };
      }
      prons.push({ phones, penalty: 0 });
    }
    map.set(word, prons);
  }
  return map;
}

// ---------- syllables ----------
const LEGAL_ONSETS = new Set([
  'S T R', 'S P L', 'S P R', 'S K R', 'P R', 'T R', 'K L', 'B L', 'S T', 'S K', 'S P', 'F R', 'G R', 'D R', 'K R', 'B R',
  'P L', 'G L', 'F L', 'S L', 'S W', 'T W', 'K W', 'SH R', 'TH R', 'S M', 'S N',
].map(s => s.split(' ').map(x => P[x]).join(',')));
const skey = (s) => s.onset.join(',') + '|' + s.nucleus + '|' + s.coda.join(',') + '|' + s.stress;

function syllabify(pron) {
  const ph = pron.phones;
  const vi = [];
  ph.forEach((x, i) => { if (isVowel(x.p)) vi.push(i); });
  if (!vi.length) return [];
  const onsets = vi.map(() => []), codas = vi.map(() => []);
  onsets[0] = ph.slice(0, vi[0]).map(x => x.p);
  codas[codas.length - 1] = ph.slice(vi[vi.length - 1] + 1).map(x => x.p);
  for (let k = 0; k < vi.length - 1; k++) {
    const between = ph.slice(vi[k] + 1, vi[k + 1]).map(x => x.p);
    let split = between.length;
    if (between.length) {
      split = between.length - 1;
      for (let len = Math.min(3, between.length); len >= 2; len--) {
        if (LEGAL_ONSETS.has(between.slice(-len).join(','))) { split = between.length - len; break; }
      }
    }
    if (split === 0 && between[0] === P.R && between.length >= 1 && stressed(ph[vi[k]].s)) split = 1;
    codas[k] = between.slice(0, split);
    onsets[k + 1] = between.slice(split);
  }
  // Before a coda R the tense/lax contrast collapses (near/hear, poor/sure, fair/air): CMU splits these inconsistently.
  const PRE_R = new Map([[P.IY, P.IH], [P.UW, P.UH], [P.EY, P.EH]]);
  return vi.map((i, k) => {
    let nuc = ph[i].p;
    if (codas[k].length && codas[k][0] === P.R && PRE_R.has(nuc)) nuc = PRE_R.get(nuc);
    return { onset: onsets[k], nucleus: nuc, coda: codas[k], stress: ph[i].s < 0 ? NONE : ph[i].s };
  });
}

// ---------- scoring ----------
const NP = PH.length;
function makeTables(anchor, extend) {
  const v = new Float64Array(NP * NP).fill(-1.5), c = new Float64Array(NP * NP).fill(-0.5);
  for (let a = 0; a < NP; a++) for (let b = 0; b < NP; b++) {
    const i = a * NP + b;
    if (a === b) { v[i] = 4.0; c[i] = 1.0; } else if (MANNER[a] === MANNER[b]) c[i] = 0.5;
  }
  const set = (m, a, b, x) => { m[a * NP + b] = x; m[b * NP + a] = x; };
  [['AH', 'UH'], ['AH', 'IH'], ['AH', 'ER'], ['IH', 'EH'], ['IH', 'IY'], ['EH', 'AE'], ['AE', 'AA'], ['AA', 'AO'],
   ['AA', 'AH'], ['AE', 'AH'], ['AO', 'OW'], ['UW', 'UH'], ['EY', 'EH'], ['AY', 'AA'], ['OW', 'UW'], ['AW', 'AA']]
    .forEach(([a, b]) => set(v, P[a], P[b], 1.5));
  [['T', 'D', .8], ['S', 'Z', .8], ['F', 'V', .8], ['K', 'G', .8], ['P', 'B', .8], ['SH', 'ZH', .8], ['CH', 'JH', .8],
   ['TH', 'DH', .8], ['S', 'SH', .7], ['Z', 'ZH', .7], ['SH', 'CH', .75], ['ZH', 'JH', .75]]
    .forEach(([a, b, x]) => set(c, P[a], P[b], x));
  let cross = -Infinity;
  for (let a = 0; a < NP; a++) if (isVowel(a)) for (let b = 0; b < NP; b++) if (isVowel(b) && b !== a) cross = Math.max(cross, v[a * NP + b]);
  return { v, c, anchor, extend, maxCrossVowel: cross };
}
const REDUCIBLE = new Set([P.AH, P.IH, P.ER]);

function makeScorer(t) {
  const vowelScore = (an, au, bn, bu) => {
    const base = t.v[an * NP + bn];
    const aR = au && REDUCIBLE.has(an), bR = bu && REDUCIBLE.has(bn);
    const floor = (aR && (REDUCIBLE.has(bn) || bn === P.UH)) || (bR && (REDUCIBLE.has(an) || an === P.UH));
    return floor ? Math.max(base, 2.5) : base;
  };
  const bestPairing = (sh, i, lg, j) => {
    if (i === sh.length) return 0;
    if (lg.length - j < sh.length - i) return -Infinity;
    const take = t.c[sh[i] * NP + lg[j]] + bestPairing(sh, i + 1, lg, j + 1);
    const skip = bestPairing(sh, i, lg, j + 1);
    return Math.max(take, skip);
  };
  const codaScore = (x, y) => {
    if (!x.length && !y.length) return 1.0;
    const [sh, lg] = x.length <= y.length ? [x, y] : [y, x];
    const unpaired = (lg.length - sh.length) * -0.75;
    if (!sh.length) return unpaired / lg.length;
    return (bestPairing(sh, 0, lg, 0) + unpaired) / lg.length;
  };
  const stressScore = (a, b) => {
    const x = stressed(a), y = stressed(b);
    return x && y ? 0.5 : (!x && !y ? 0 : -0.5);
  };
  const vs = (a, b) => vowelScore(a.nucleus, a.stress === NONE, b.nucleus, b.stress === NONE);
  return { vowelScore, codaScore, stressScore, vs, score: (a, b) => vs(a, b) + codaScore(a.coda, b.coda) + stressScore(a.stress, b.stress) };
}

// ---------- text ----------
const FUNCTION_WORDS = new Set(('a an the and or but of to in on at for with by from is are was were be been am i you he she it we they me ' +
  'my your his her its our their this that these those as if so do does did not no yo uh').split(' '));

const CLIPPINGS = {
  "'em": 'them', em: 'them', "'cause": 'because', cuz: 'because', "'bout": 'about', "'til": 'until', til: 'until',
  "'round": 'around', "'fore": 'before', "o'er": 'over', "ne'er": 'never', "e'er": 'ever', "e'en": 'even', "'tis": 'it is',
  "'twas": 'it was', "'twere": 'it were', "'neath": 'beneath', "'gainst": 'against', "heav'n": 'heaven', "ev'ry": 'every',
  "pow'r": 'power', "flow'r": 'flower', "o'erhead": 'overhead', "ev'n": 'even', "ne'er-do-well": 'never do well',
};
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const under100 = (n) => n < 20 ? ONES[n] : (n % 10 === 0 ? TENS[n / 10 | 0] : TENS[n / 10 | 0] + ' ' + ONES[n % 10]);
function spellOut(n) {
  if (n >= 0 && n < 100) return under100(n);
  if (n === 100) return 'one hundred';
  if (n >= 1900 && n < 2000) { const r = n % 100; return r === 0 ? 'nineteen hundred' : 'nineteen ' + (r < 10 ? 'oh ' + ONES[r] : under100(r)); }
  if (n >= 2000 && n < 2100) { const r = n % 100; return r === 0 ? 'two thousand' : 'two thousand ' + under100(r); }
  return null;
}
function collapseRuns(s, keep) {
  let out = '', changed = false;
  const ch = Array.from(s);
  for (let i = 0; i < ch.length;) {
    let j = i; while (j < ch.length && ch[j] === ch[i]) j++;
    const run = j - i;
    if (run >= 3 && /\p{L}/u.test(ch[i])) { out += ch[i].repeat(keep); changed = true; } else out += ch[i].repeat(run);
    i = j;
  }
  return changed ? out : null;
}
function candidates(key) {
  const out = [key];
  const add = (s) => { if (s && !out.includes(s)) out.push(s); };
  if (CLIPPINGS[key]) add(CLIPPINGS[key]);
  if (key.endsWith("in'")) add(key.slice(0, -1) + 'g');
  if (key.endsWith('in') && key.length > 3) add(key + 'g');
  if (key.endsWith("'s")) add(key.slice(0, -2));
  if (key.endsWith("'d") && key.length > 4) { add(key.slice(0, -2) + 'ed'); add(key.slice(0, -2) + 'd'); }
  if (key.startsWith("'")) add(key.slice(1));
  if (key.endsWith("'")) add(key.slice(0, -1));
  const one = collapseRuns(key, 1); if (one) add(one);
  const two = collapseRuns(key, 2); if (two) add(two);
  if (/^\d+$/.test(key)) { const w = spellOut(parseInt(key, 10)); if (w) add(w); }
  return out;
}

// ---------- grapheme to phoneme (fallback guess) ----------
const GRAPHEMES = [
  ['igh', ['AY']], ['tch', ['CH']], ['ee', ['IY']], ['ea', ['IY']], ['oo', ['UW']], ['ai', ['EY']], ['ay', ['EY']], ['oa', ['OW']],
  ['ow', ['OW']], ['ou', ['AW']], ['oi', ['OY']], ['oy', ['OY']], ['aw', ['AO']], ['au', ['AO']],
  ['sh', ['SH']], ['ch', ['CH']], ['th', ['TH']], ['ng', ['NG']], ['ck', ['K']], ['ph', ['F']], ['wh', ['W']], ['qu', ['K', 'W']],
  ['a', ['AE']], ['e', ['EH']], ['i', ['IH']], ['o', ['AA']], ['u', ['AH']],
  ['b', ['B']], ['d', ['D']], ['f', ['F']], ['g', ['G']], ['h', ['HH']], ['j', ['JH']], ['k', ['K']], ['l', ['L']], ['m', ['M']],
  ['n', ['N']], ['p', ['P']], ['q', ['K']], ['r', ['R']], ['s', ['S']], ['t', ['T']], ['v', ['V']], ['w', ['W']], ['x', ['K', 'S']], ['z', ['Z']],
].map(([g, ps]) => [g, ps.map(x => P[x])]);
const hasV = (l) => /[aeiouy]/.test(l);
function g2p(word) {
  let letters = Array.from(word.toLowerCase()).filter(c => /[a-z]/.test(c));
  let plural = false;
  if (letters.length > 3 && letters[letters.length - 2] === 'e' && letters[letters.length - 1] === 's'
      && !'aeiouyszxhc'.includes(letters[letters.length - 3]) && letters.slice(0, -2).some(hasV)) {
    letters.splice(letters.length - 2, 2); letters.push('e'); plural = true;
  }
  let magicE = false;
  if (letters.length > 2 && letters[letters.length - 1] === 'e' && !'aeiou'.includes(letters[letters.length - 2])
      && letters.slice(0, -1).some(hasV)) { letters.pop(); magicE = true; }
  let lastVowel = -1;
  for (let k = letters.length - 1; k >= 0; k--) if ('aeiou'.includes(letters[k])) { lastVowel = k; break; }
  const ph = []; let longVowelAt = null; let i = 0;
  while (i < letters.length) {
    const c = letters[i];
    if (magicE && i === lastVowel && 'aeiou'.includes(c) && (i === 0 || !'aeiou'.includes(letters[i - 1]))
        && (letters.length - i === 2 || (letters.length - i === 3 && letters[i + 1] === 't' && letters[i + 2] === 'h'))) {
      longVowelAt = ph.length;
      ph.push({ a: P.EY, e: P.IY, i: P.AY, o: P.OW, u: P.UW }[c] ?? P.AH); i++; continue;
    }
    if (i > 0 && letters[i - 1] === c && !'aeiou'.includes(c)) { i++; continue; }
    if (c === 'c') {
      const next = i + 1 < letters.length ? letters[i + 1] : ' ';
      if (next === 'h') { ph.push(P.CH); i += 2; continue; }
      ph.push('eiy'.includes(next) ? P.S : P.K); i++; continue;
    }
    if (c === 'y') { ph.push(i === 0 ? P.Y : P.IY); i++; continue; }
    let matched = false;
    for (const [g, ps] of GRAPHEMES) {
      if (letters.length - i >= g.length && letters.slice(i, i + g.length).join('') === g) { ph.push(...ps); i += g.length; matched = true; break; }
    }
    if (!matched) i++;
  }
  if (!ph.some(isVowel)) return null;
  if (plural && ph.length) ph.push([P.P, P.T, P.K, P.F, P.TH].includes(ph[ph.length - 1]) ? P.S : P.Z);
  let seen = false;
  const phones = ph.map((p, index) => {
    if (!isVowel(p)) return mk(p);
    if (!seen) { seen = true; return mk(p, PRIMARY); }
    return mk(p, index === longVowelAt ? SECONDARY : NONE);
  });
  return { phones, penalty: 1.0 };
}

// ---------- accent variants ----------
const VOICED = new Set('B D G V DH Z ZH JH M N NG L R W Y'.split(' ').map(x => P[x]));
const CLUSTERS = [['S', 'T'], ['N', 'D'], ['L', 'D'], ['S', 'K']].map(c => c.map(x => P[x]));
function variantsOf(p, functionWord) {
  const out = [p];
  const add = (phones, penalty) => {
    if (out.some(o => samePhones(o.phones, phones))) return;
    out.push({ phones, penalty: p.penalty + penalty });
  };
  const ph = p.phones, n = ph.length;
  const V = (x, s) => mk(x, s);
  if (n >= 2 && ph[n - 2].p === P.IH && ph[n - 2].s === NONE && ph[n - 1].p === P.NG) {
    add([...ph.slice(0, n - 2), V(P.IH, NONE), mk(P.N)], 0.2);
    add([...ph.slice(0, n - 2), V(P.AH, NONE), mk(P.N)], 0.2);
  }
  if (n >= 1 && ph[n - 1].p === P.ER && ph[n - 1].s === NONE) add([...ph.slice(0, n - 1), V(P.AH, NONE)], 0.2);
  if (n >= 2 && CLUSTERS.some(c => c[0] === ph[n - 2].p && c[1] === ph[n - 1].p)) add(ph.slice(0, n - 1), 0.3);
  if (n >= 1 && ph[n - 1].p === P.TH) add([...ph.slice(0, n - 1), mk(P.F)], 0.4);
  if (n >= 1 && ph[0].p === P.DH) add([mk(P.D), ...ph.slice(1)], 0.4);
  { // /ay/ monophthongization
    let i = -1;
    for (let k = 0; k < n; k++) if (ph[k].p === P.AY && (k === n - 1 || VOICED.has(ph[k + 1].p))) { i = k; break; }
    if (i >= 0) { const c = ph.slice(); c[i] = V(P.AA, ph[i].s); add(c, 0.3); }
  }
  for (const [from, to] of [[P.IH, P.EH], [P.EH, P.IH]]) {
    if (n < 2) continue;
    const c = ph.slice(); let changed = false;
    for (let i = 0; i < n - 1; i++) if (ph[i].p === from && (ph[i + 1].p === P.N || ph[i + 1].p === P.M)) { c[i] = V(to, ph[i].s); changed = true; }
    if (changed) add(c, 0.3);
  }
  { // Southern raising
    let i = -1;
    for (let k = 0; k < n; k++) if (ph[k].p === P.AE && k + 1 < n && (ph[k + 1].p === P.N || ph[k + 1].p === P.M) && stressed(ph[k].s)) { i = k; break; }
    if (i >= 0) { const c = ph.slice(); c[i] = V(P.EY, ph[i].s); add(c, 0.35); }
  }
  const codaR = [];
  for (let k = 0; k < n; k++) if (ph[k].p === P.R && k > 0 && isVowel(ph[k - 1].p) && (k === n - 1 || !isVowel(ph[k + 1].p))) codaR.push(k);
  if (codaR.length) add(ph.filter((_, k) => !codaR.includes(k)), 0.3);
  if (functionWord && ph.filter(x => isVowel(x.p)).length === 1) {
    const v = ph.findIndex(x => isVowel(x.p) && stressed(x.s));
    if (v >= 0) {
      let sq = ph.slice(0, v);
      if (v + 1 < n && ph[v + 1].p === P.R && (v + 2 >= n || !isVowel(ph[v + 2].p))) { sq.push(V(P.ER, NONE)); sq = sq.concat(ph.slice(v + 2)); }
      else { sq.push(V(P.AH, NONE)); sq = sq.concat(ph.slice(v + 1)); }
      add(sq, 0.2);
    }
  }
  for (const v of out.slice()) {
    const m = v.phones.length;
    if (m >= 3 && (v.phones[m - 1].p === P.T || v.phones[m - 1].p === P.D) && v.phones[m - 2].p === P.N) {
      add(v.phones.slice(0, -1), (v.penalty - p.penalty) + 0.25);
    }
  }
  return out;
}

// ---------- pronunciation resolver ----------
const SHORT_WORDS = new Set('an as at be by do go he if in is it me my no of on or so to up us we ox ow oh ah uh'.split(' '));
function makeResolver(dict, extrasJSON) {
  const extras = new Map();
  for (const [k, list] of Object.entries(extrasJSON || {})) extras.set(k, list.map(s => parseArpabet(s)));
  const cache = new Map();
  const dp = (w) => dict.get(w) || [];
  const phrase = (text) => {
    let phones = [];
    for (const w of text.split(' ')) { if (!w) continue; const f = dp(w)[0]; if (!f) return null; phones = phones.concat(f.phones); }
    return phones.length ? { phones, penalty: 0 } : null;
  };
  const archaic = (key) => {
    if (!key.endsWith("'st") || key.length <= 4) return null;
    const stem = key.slice(0, -3);
    const base = dp(stem)[0] || g2p(stem);
    return base ? [{ phones: base.phones.concat([mk(P.S), mk(P.T)]), penalty: 0.1 }] : null;
  };
  const inflected = (key) => {
    const letters = Array.from(key).filter(c => /\p{L}/u.test(c)).join('');
    if (letters.length < 5 || !letters.endsWith('s')) return null;
    const stems = [letters.slice(0, -1)];
    if (letters.endsWith('es')) stems.unshift(letters.slice(0, -2));
    for (const stem of stems) {
      if (stem.length < 3) continue;
      const base = dp(stem)[0];
      if (!base || !base.phones.length) continue;
      const last = base.phones[base.phones.length - 1].p;
      let ending;
      if ([P.S, P.Z, P.SH, P.ZH, P.CH, P.JH].includes(last)) ending = [mk(P.IH), mk(P.Z)];
      else if ([P.P, P.T, P.K, P.F, P.TH].includes(last)) ending = [mk(P.S)];
      else ending = [mk(P.Z)];
      if (stem.length === letters.length - 2 && !'szxhc'.includes(stem[stem.length - 1] || ' ')) continue;
      const main = { phones: base.phones.concat(ending), penalty: 0.1 };
      if (stem.includes('o')) {
        const i = main.phones.findIndex(x => x.p === P.AO && stressed(x.s));
        if (i >= 0) { const alt = main.phones.slice(); alt[i] = mk(P.OW, alt[i].s); return [main, { phones: alt, penalty: 0.15 }]; }
      }
      return [main];
    }
    return null;
  };
  const compound = (key) => {
    const letters = Array.from(key).filter(c => /\p{L}/u.test(c));
    const n = letters.length;
    if (n < 4) return null;
    const known = (a, b) => {
      const part = letters.slice(a, b).join('');
      if (part === 'ly' && b === n) return { phones: [mk(P.L), mk(P.IY, NONE)], penalty: 0 };
      if (!(part.length >= 3 || SHORT_WORDS.has(part))) return null;
      return dp(part)[0] || null;
    };
    const join = (parts) => ({ phones: parts.flatMap(x => x.phones), penalty: 0.3 });
    for (let i = n - 2; i >= 2; i--) { const a = known(0, i), b = known(i, n); if (a && b) return join([a, b]); }
    if (n < 6) return null;
    for (let i = n - 4; i >= 2; i--) {
      const a = known(0, i); if (!a) continue;
      for (let j = n - 2; j >= i + 2; j--) { const b = known(i, j), c = known(j, n); if (b && c) return join([a, b, c]); }
    }
    return null;
  };
  const lookUp = (key) => {
    if (!key) return [];
    const direct = dp(key);
    if (direct.length) {
      const alt = (extras.get('+' + key) || []).map(x => ({ phones: x.phones, penalty: 0.05 }));
      return direct.concat(alt);
    }
    const ex = extras.get(key); if (ex && ex.length) return ex;
    const ar = archaic(key); if (ar) return ar;
    for (const cand of candidates(key).slice(1)) { const p = phrase(cand); if (p) return [p]; }
    const inf = inflected(key); if (inf) return inf;
    const co = compound(key); if (co) return [co];
    const g = g2p(key); if (g) return [g];
    return [];
  };
  return {
    resolve(key) {
      key = key.toLowerCase();
      if (cache.has(key)) return cache.get(key);
      const base = lookUp(key), all = [], fw = FUNCTION_WORDS.has(key);
      for (const p of base) for (const v of variantsOf(p, fw)) if (!all.some(a => samePhones(a.phones, v.phones))) all.push(v);
      cache.set(key, all);
      return all;
    },
  };
}

// ---------- parsing ----------
function isHeaderLine(t) { t = t.trim(); return t.length >= 2 && t[0] === '[' && t[t.length - 1] === ']'; }
const RE_WORD_START = /[\p{L}\p{N}]/u, RE_WORD = /[\p{L}\p{N}\p{M}]/u, RE_LETTER = /\p{L}/u;
function tokenize(line, offset) {
  // Walk by code point but track UTF-16 offsets (JS strings are UTF-16, like the app's ranges).
  const cps = Array.from(line);
  const tokens = [];
  let depth = 0, pos = offset, i = 0;
  const apos = (c) => c === "'" || c === '’';
  while (i < cps.length) {
    const c = cps[i];
    if (c === '(') depth++;
    if (c === ')') depth = Math.max(0, depth - 1);
    const startsWord = (RE_WORD_START.test(c) && !/\p{M}/u.test(c)) || (apos(c) && i + 1 < cps.length && RE_WORD_START.test(cps[i + 1]));
    if (!startsWord) { pos += c.length; i++; continue; }
    const start = pos; let text = '';
    while (i < cps.length) {
      const d = cps[i];
      const hyphenJoin = d === '-' && i > 0 && i + 1 < cps.length && RE_LETTER.test(cps[i - 1]) && RE_LETTER.test(cps[i + 1]);
      if (!(RE_WORD.test(d) || apos(d) || hyphenJoin)) break;
      text += d; pos += d.length; i++;
    }
    tokens.push({ text, key: text.replace(/’/g, "'").toLowerCase(), start, end: pos, adlib: depth > 0 });
  }
  return tokens;
}
function parseSong(text) {
  const lines = []; let section = 0, offset = 0;
  text.split('\n').forEach((raw, index) => {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const t = line.trim();
    let kind;
    if (!t) kind = 'blank'; else if (isHeaderLine(line)) { kind = 'header'; section++; } else if (t[0] === '#') kind = 'note'; else kind = 'lyric';
    lines.push({ index, kind, section, start: offset, end: offset + line.length, tokens: kind === 'lyric' ? tokenize(line, offset) : [] });
    offset += raw.length + 1;
  });
  return lines;
}

// ---------- matcher ----------
const refKey = (line, token, syl) => line * 1048576 + token * 1024 + syl;

function makeMatcher(resolver, tables) {
  const sc = makeScorer(tables);
  const GUESS = 0.6;
  const eff = (o, base) => o.penalty - GUESS * base.penalty;

  function addAlternateSplits(per, base, penalty) {
    if (base.length < 2) return;
    const add = (k, s, extra) => {
      const key = skey(s);
      if (per[k].some(o => skey(o.syl) === key)) return;
      per[k].push({ syl: s, penalty: penalty + extra });
    };
    for (let k = 0; k < base.length - 1; k++) {
      if (!(stressed(base[k].stress) && base[k + 1].stress !== PRIMARY)) continue;
      const b = base[k], next = base[k + 1];
      if (next.onset.length) add(k, { onset: b.onset, nucleus: b.nucleus, coda: b.coda.concat([next.onset[0]]), stress: b.stress }, 0.2);
      const last = base[base.length - 1];
      if (base.slice(k + 1).every(s => s.stress !== PRIMARY) && last.coda.length && last.coda.join(',') !== b.coda.join(',')) {
        add(k, { onset: b.onset, nucleus: b.nucleus, coda: last.coda, stress: b.stress }, 0.3);
      }
    }
  }
  function splitRange(tok, count) {
    if (count <= 1) return [[tok.start, tok.end]];
    const len = tok.end - tok.start;
    const units = tok.text; // UTF-16 string
    const groups = [];
    for (let i = 0; i < units.length; i++) {
      if ('aeiouyAEIOUY'.includes(units[i])) {
        const last = groups[groups.length - 1];
        if (last && last.end === i) last.end = i + 1; else groups.push({ start: i, end: i + 1 });
      }
    }
    const bounds = [];
    if (groups.length === count) for (let k = 1; k < count; k++) bounds.push(tok.start + Math.floor((groups[k - 1].end + groups[k].start + 1) / 2));
    else for (let k = 1; k < count; k++) bounds.push(tok.start + Math.floor(len * k / count));
    const edges = [tok.start, ...bounds, tok.end];
    return Array.from({ length: count }, (_, k) => [edges[k], Math.max(edges[k], edges[k + 1])]);
  }

  function placeLine(line) {
    const pending = [];
    let lastWord = -1;
    line.tokens.forEach((t, i) => { if (!t.adlib) lastWord = i; });
    line.tokens.forEach((token, ti) => {
      const resolved = resolver.resolve(token.key);
      const first = resolved[0]; if (!first) return;
      const base = syllabify(first); if (!base.length) return;
      const per = base.map(s => [{ syl: s, penalty: first.penalty }]);
      const keepFull = ti === lastWord && FUNCTION_WORDS.has(token.key);
      const splittable = [[base, first.penalty]];
      for (const p of resolved.slice(1)) {
        const s = syllabify(p);
        if (s.length !== base.length) continue;
        if (keepFull && s.some((x, k) => x.stress === NONE && stressed(base[k].stress))) continue;
        for (let k = 0; k < s.length; k++) {
          const key = skey(s[k]);
          if (!per[k].some(o => skey(o.syl) === key)) per[k].push({ syl: s[k], penalty: p.penalty });
        }
        if (p.penalty <= first.penalty + 0.1) splittable.push([s, p.penalty]);
      }
      if (base.length >= 2) for (const [s, pen] of splittable) addAlternateSplits(per, s, pen);
      pending.push({ token: ti, t: token, options: per });
    });
    const realFinal = lastWord;
    const finalToken = pending.some(p => p.token === realFinal) ? realFinal : null;
    let remaining = pending.filter(p => !p.t.adlib).reduce((a, p) => a + p.options.length, 0) + (realFinal >= 0 && finalToken === null ? 1 : 0);
    const out = [];
    for (const p of pending) {
      const ranges = splitRange(p.t, p.options.length);
      p.options.forEach((opts, k) => {
        if (!p.t.adlib) remaining--;
        out.push({
          ref: refKey(line.index, p.token, k), line: line.index, token: p.token, syllable: k,
          syl: opts[0].syl, options: opts, start: ranges[k][0], end: ranges[k][1],
          isFinalWord: p.token === finalToken, isFunction: FUNCTION_WORDS.has(p.t.key),
          fromEnd: p.t.adlib ? Infinity : remaining, wordKey: p.t.key, adlib: p.t.adlib,
        });
      });
    }
    return out;
  }

  function pairScore(xs, ys) {
    let best = -Infinity;
    for (const a of xs) for (const b of ys) {
      const pen = eff(a, xs[0]) + eff(b, ys[0]);
      if (sc.vs(a.syl, b.syl) + 1.5 - pen <= best) continue;
      best = Math.max(best, sc.score(a.syl, b.syl) - pen);
    }
    return best;
  }
  function pairDetail(xs, ys) {
    if (xs.length === 1 && ys.length === 1) return { score: 0, penalty: 0 };
    const base = eff(xs[0], xs[0]) + eff(ys[0], ys[0]);
    let best = { score: -Infinity, penalty: 0 };
    for (const a of xs) for (const b of ys) {
      const pen = eff(a, xs[0]) + eff(b, ys[0]);
      const s = sc.score(a.syl, b.syl) - pen;
      if (s > best.score) best = { score: s, penalty: Math.max(0, pen - base) };
    }
    return best;
  }
  const isSuffixSyllable = (s) => {
    if (s.stress !== NONE) return false;
    const c = s.coda.join(','), o = s.onset.join(',');
    if (s.nucleus === P.IH && c === String(P.NG)) return true;
    if (o === String(P.SH) && s.nucleus === P.AH && c === String(P.N)) return true;
    if (o === String(P.L) && s.nucleus === P.IY && c === '') return true;
    if ((s.nucleus === P.IH || s.nucleus === P.AH) && (c === String(P.D) || c === String(P.Z))) return true;
    return false;
  };

  function extendAnchor(p, q, s, seq) {
    const extend = tables.extend, anchorT = tables.anchor;
    let pairs = [[p, q]], scores = [s], skips = 0;
    const lineA = seq[p].line, lineB = seq[q].line;
    const usable = (i, j) => {
      if (i < 0 || j < 0 || i >= seq.length || j >= seq.length) return false;
      if (seq[i].line !== lineA || seq[j].line !== lineB || seq[i].wordKey === seq[j].wordKey) return false;
      const xf = seq[i].isFunction && !seq[i].isFinalWord, yf = seq[j].isFunction && !seq[j].isFinalWord;
      if (xf && yf) return false;
      if (!(xf || yf)) return true;
      return seq[i].options.some(a => a.syl.onset.length && seq[j].options.some(o => o.syl.onset.join(',') === a.syl.onset.join(',')));
    };
    const patterns = [[0, 0], [1, 0], [0, 1], [2, 0], [0, 2]];
    const next = (dir) => {
      const edge = dir < 0 ? pairs[0] : pairs[pairs.length - 1];
      let best = null;
      for (const [si, sj] of patterns) {
        if (skips + si + sj > 2) continue;
        const i = edge[0] + dir * (1 + si), j = edge[1] + dir * (1 + sj);
        if (!usable(i, j)) continue;
        let ok = true;
        for (let d = 1; d <= si; d++) { const k = edge[0] + dir * d; if (stressed(seq[k].syl.stress) && !seq[k].isFunction) ok = false; }
        for (let d = 1; d <= sj; d++) { const k = edge[1] + dir * d; if (stressed(seq[k].syl.stress) && !seq[k].isFunction) ok = false; }
        if (!ok) continue;
        if (dir < 0) { if (!(j > pairs[pairs.length - 1][0])) continue; } else if (!(i < pairs[0][1])) continue;
        let score = pairScore(seq[i].options, seq[j].options) - 0.5 * (si + sj);
        if ((seq[i].isFunction && !seq[i].isFinalWord) || (seq[j].isFunction && !seq[j].isFinalWord)) score = Math.min(score, anchorT - 0.01);
        if (score >= extend && (best === null || score > best.score)) best = { i, j, score, cost: si + sj };
      }
      return best;
    };
    for (let n; (n = next(-1));) { pairs.unshift([n.i, n.j]); scores.unshift(n.score); skips += n.cost; }
    for (let n; (n = next(1));) { pairs.push([n.i, n.j]); scores.push(n.score); skips += n.cost; }
    const weakEnd = (k) => {
      const [i, j] = pairs[k];
      return !stressed(seq[i].syl.stress) && !stressed(seq[j].syl.stress) && scores[k] < anchorT;
    };
    while (pairs.length > 1 && weakEnd(0)) { pairs.shift(); scores.shift(); }
    while (pairs.length > 1 && weakEnd(pairs.length - 1)) { pairs.pop(); scores.pop(); }
    const keep = pairs.map((_, k) => k).filter(k => !weakEnd(k));
    pairs = keep.map(k => pairs[k]); scores = keep.map(k => scores[k]);
    if (!pairs.length) return null;
    if (!pairs.some(([i, j]) => stressed(seq[i].syl.stress) || stressed(seq[j].syl.stress))) return null;
    const a = pairs.map(x => seq[x[0]]), b = pairs.map(x => seq[x[1]]);
    if (!(pairs[pairs.length - 1][0] < pairs[0][1])) return null;
    const length = pairs.length;
    const score = scores.reduce((x, y) => x + y, 0) / length;
    const multiToken = new Set(a.map(x => x.token)).size > 1 || new Set(b.map(x => x.token)).size > 1;
    let kind;
    if (length >= 2) kind = multiToken ? 'multiWord' : 'multisyllabic';
    else { const x = a[0].syl, y = b[0].syl; kind = x.nucleus === y.nucleus && x.coda.join(',') === y.coda.join(',') ? 'perfect' : 'slant'; }
    const endsLine = (side) => {
      const last = side[side.length - 1];
      if (last.fromEnd === 0) return true;
      if (!(last.fromEnd <= 2)) return false;
      const tail = seq.filter(x => x.line === last.line && x.ref > last.ref);
      return tail.length > 0 && tail.length === last.fromEnd && tail.every(x => !stressed(x.syl.stress) || x.isFunction);
    };
    const isInternal = !endsLine(a) && !endsLine(b);
    const lineFinal = (side) => side.some(x => x.isFinalWord);
    if (a.every(x => x.isFunction) && !lineFinal(a)) return null;
    if (b.every(x => x.isFunction) && !lineFinal(b)) return null;
    if (length === 1) {
      let codaOK = false;
      outer: for (const x of a[0].options) for (const y of b[0].options) if (sc.codaScore(x.syl.coda, y.syl.coda) >= 0) { codaOK = true; break outer; }
      if (!codaOK) return null;
      if (isSuffixSyllable(a[0].syl) && isSuffixSyllable(b[0].syl)) return null;
    }
    return { link: { a: a.map(x => x.ref), b: b.map(x => x.ref), score, kind, isInternal, pairScores: scores }, pairs };
  }

  function links(window, target) {
    const seen = new Set();
    const seq = window.concat(target).filter(p => { if (seen.has(p.ref)) return false; seen.add(p.ref); return true; }).sort((x, y) => x.ref - y.ref);
    const targetRefs = new Set(target.map(p => p.ref));
    const anchor = tables.anchor;
    const wordIds = new Map();
    const wordID = seq.map(p => { if (!wordIds.has(p.wordKey)) wordIds.set(p.wordKey, wordIds.size); return wordIds.get(p.wordKey); });
    const isTarget = seq.map(p => targetRefs.has(p.ref));
    const keys = seq.map(p => {
      const out = [];
      for (const o of p.options) {
        const n = o.syl.nucleus, u = o.syl.stress === NONE;
        if (!out.some(k => k[0] === n && k[1] === u)) out.push([n, u]);
      }
      return out;
    });
    const reducible = seq.map(p => p.options.some(o => [P.AH, P.IH, P.ER, P.UH].includes(o.syl.nucleus)));
    const vowelMask = seq.map(p => p.options.reduce((m, o) => m | (1n << BigInt(o.syl.nucleus)), 0n));
    const reducedCanAnchor = 2.5 >= anchor - 1.5, crossCanAnchor = tables.maxCrossVowel >= anchor - 1.5;
    const candidates = [];
    const inCandidate = new Set();
    const key = (p, q) => p * 65536 + q;
    for (let q = 0; q < seq.length; q++) {
      if (!isTarget[q]) continue;
      for (let p = 0; p < q; p++) {
        if (wordID[p] === wordID[q]) continue;
        if (seq[p].line === seq[q].line && seq[p].token === seq[q].token) continue;
        const shareVowel = crossCanAnchor || (vowelMask[p] & vowelMask[q]) !== 0n;
        if (!(shareVowel || (reducedCanAnchor && reducible[p] && reducible[q]))) continue;
        if ((seq[p].isFunction && !seq[p].isFinalWord) || (seq[q].isFunction && !seq[q].isFinalWord)) continue;
        if (!(stressed(seq[p].syl.stress) || stressed(seq[q].syl.stress) || seq[p].fromEnd < 3 || seq[q].fromEnd < 3)) continue;
        let bv = -Infinity;
        for (const [n1, u1] of keys[p]) for (const [n2, u2] of keys[q]) bv = Math.max(bv, sc.vowelScore(n1, u1, n2, u2));
        if (bv < anchor - 1.5) continue;
        const s = pairScore(seq[p].options, seq[q].options);
        if (s < anchor) continue;
        if (inCandidate.has(key(p, q))) continue;
        const c = extendAnchor(p, q, s, seq);
        if (c) { candidates.push(c); c.pairs.forEach(pr => inCandidate.add(key(pr[0], pr[1]))); }
      }
    }
    candidates.sort((x, y) => (y.link.a.length - x.link.a.length) || (y.link.score - x.link.score));
    const covered = new Set(), out = [];
    for (const c of candidates) {
      if (c.pairs.every(pr => covered.has(key(pr[0], pr[1])))) continue;
      const merges = c.pairs.map((pr, k) => c.link.pairScores[k] - 2 * pairDetail(seq[pr[0]].options, seq[pr[1]].options).penalty);
      out.push(Object.assign({}, c.link, { mergeScores: merges }));
      c.pairs.forEach(pr => covered.add(key(pr[0], pr[1])));
    }
    return out;
  }
  return { placeLine, links, pairScore, tables };
}

// ---------- families ----------

// Clusters one family's members into groups that rhyme with each other. Syllables of one multisyllabic rhyme are glued into a
// unit first (a whole rhyme is never split); units then merge best-first while their members' best matches average >= theta.
function refineFamily(set, unitOf, byRef, matcher, theta, direct) {
  const n = set.length;
  const S = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = byRef.get(set[i]), b = byRef.get(set[j]);
    let v;
    if (!a || !b) v = 6;
    else if (a.wordKey === b.wordKey) v = 6;   // the same word again: always together
    else v = matcher.pairScore(a.options, b.options);
    const d = direct.get(set[i] < set[j] ? set[i] + ',' + set[j] : set[j] + ',' + set[i]);
    if (d !== undefined && d > v) v = d;   // a pair the matcher linked directly keeps its link score
    S[i][j] = S[j][i] = v;
  }
  const byUnit = new Map();
  set.forEach((r, i) => { const u = unitOf(r); if (!byUnit.has(u)) byUnit.set(u, []); byUnit.get(u).push(i); });
  let clusters = [...byUnit.values()];
  const sim = (c1, c2) => {
    let tot = 0;
    for (const x of c1) for (const y of c2) tot += S[x][y];
    return tot / (c1.length * c2.length);
  };
  for (;;) {
    let bi = -1, bj = -1, best = -Infinity;
    for (let i = 0; i < clusters.length; i++) for (let j = i + 1; j < clusters.length; j++) {
      const v = sim(clusters[i], clusters[j]);
      if (v > best) { best = v; bi = i; bj = j; }
    }
    if (bi < 0 || best < theta) break;
    clusters[bi] = clusters[bi].concat(clusters[bj]);
    clusters.splice(bj, 1);
  }
  return clusters.map(c => c.map(i => set[i]).sort((x, y) => x - y)).sort((x, y) => x[0] - y[0]);
}
function groupFamilies(links, tables, byRef, matcher, theta) {
  const index = new Map(), refs = [];
  const id = (r) => { if (!index.has(r)) { index.set(r, refs.length); refs.push(r); } return index.get(r); };
  const pairIDs = links.map(l => l.a.map((x, k) => [id(x), id(l.b[k])]));
  const parent = refs.map((_, i) => i), size = refs.map(() => 1);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (x, y) => {
    const rx = find(x), ry = find(y); if (rx === ry) return;
    const keep = Math.min(rx, ry), drop = Math.max(rx, ry);
    parent[drop] = keep; size[keep] += size[drop];
  };
    links.forEach((l, li) => pairIDs[li].forEach(([x, y], k) => { if (l.mergeScores[k] >= tables.anchor) union(x, y); }));
  const follow = new Map();   // a syllable that only attached weakly (as part of a multi-syllable match) follows its partner
  links.forEach((l, li) => pairIDs[li].forEach(([x, y], k) => {
    if (l.mergeScores[k] < tables.anchor && (size[find(x)] === 1 || size[find(y)] === 1)) {
      const xSingle = size[find(x)] === 1;
      union(x, y);
      if (l.a.length >= 2 || l.pairScores[k] >= tables.anchor) { const [sId, pId] = xSingle ? [x, y] : [y, x]; if (!follow.has(sId)) follow.set(sId, pId); }
    }
  }));
  const gparent = refs.map((_, i) => i);
  const gfind = (x) => { while (gparent[x] !== x) { gparent[x] = gparent[gparent[x]]; x = gparent[x]; } return x; };
  const gunion = (x, y) => { const rx = gfind(x), ry = gfind(y); if (rx !== ry) gparent[Math.max(rx, ry)] = Math.min(rx, ry); };
  links.forEach((l, li) => { if (l.a.length < 2) return; pairIDs[li].forEach(([x, y], k) => { if (l.mergeScores[k] < tables.anchor) return; gunion(x, y); if (k > 0 && l.mergeScores[k - 1] >= tables.anchor) { gunion(x, pairIDs[li][k - 1][0]); gunion(y, pairIDs[li][k - 1][1]); } }); });
  const direct = new Map();
  links.forEach((l, li) => l.a.forEach((x, k) => { const y = l.b[k]; const key = x < y ? x + ',' + y : y + ',' + x; if ((direct.get(key) ?? -Infinity) < l.pairScores[k]) direct.set(key, l.pairScores[k]); }));
  let members = new Map();
  refs.forEach((r, i) => { const root = find(i); if (!members.has(root)) members.set(root, []); members.get(root).push(r); });
  // Single-link chaining can join families that only touch through one ambiguous syllable. Split each family back into
  // groups whose members rhyme with each other on average (average-linkage clustering over the family's own members).
  const cluster = new Map();   // ref -> cluster key
  if (byRef && matcher && theta != null) {
    const refined = new Map();
    for (const [root, set] of members) {
      if (set.length < 3) { refined.set(root, set); set.forEach(r => cluster.set(r, root)); continue; }
      const inSet = new Set(set);
      const resolve = (id) => { let n = 0; while (follow.has(id) && n++ < 8) id = follow.get(id); return id; };
      const followers = set.filter(r => follow.has(index.get(r)) && inSet.has(refs[resolve(index.get(r))]) && refs[resolve(index.get(r))] !== r);
      const fset = new Set(followers);
      const core = set.filter(r => !fset.has(r));
      const parts = core.length >= 3 ? refineFamily(core, (r) => gfind(index.get(r)), byRef, matcher, theta, direct) : [core];
      for (const f of followers) { const target = refs[resolve(index.get(f))]; const part = parts.find(pp => pp.includes(target)); if (part) part.push(f); }
      parts.forEach((part, pi) => { part.sort((a, b) => a - b); const key = root * 4096 + pi; refined.set(key, part); part.forEach(r => cluster.set(r, key)); });
    }
    members = refined;
  } else for (const [root, set] of members) set.forEach(r => cluster.set(r, root));
  const sum = new Map(), cnt = new Map();
  links.forEach((l, li) => pairIDs[li].forEach(([x, y], k) => {
    const cx = cluster.get(refs[x]), cy = cluster.get(refs[y]);
    if (cx !== cy) return;
    sum.set(cx, (sum.get(cx) || 0) + l.pairScores[k]); cnt.set(cx, (cnt.get(cx) || 0) + 1);
  }));
  const ceiling = 6.0, fams = [];
  for (const [root, set] of members) {
    if (set.length < 2) continue;
    const mean = (sum.get(root) || 0) / Math.max(1, cnt.get(root) || 0);
    const strength = Math.min(1, Math.max(0, (mean - tables.extend) / (ceiling - tables.extend)));
    set.sort((a, b) => a - b);
    fams.push({ members: set, strength, color: -1 });
  }
  fams.sort((a, b) => a.members[0] - b.members[0]);
  return fams;
}
function assignColors(fams, paletteSize) {
  const used = new Set(); let cycle = 0;
  fams.forEach((f, i) => {
    f.id = i;
    let free = -1;
    for (let c = 0; c < paletteSize; c++) if (!used.has(c)) { free = c; break; }
    if (free >= 0) { f.color = free; used.add(free); } else { f.color = cycle % paletteSize; cycle++; }
  });
}

// ---------- analyzer ----------
const LOOKBACK = 4, MAX_WINDOW = 24, PALETTE = 12;
function makeEngine(dictBuffer, extrasJSON) {
  const dict = decodeDictionary(dictBuffer);
  const resolver = makeResolver(dict, extrasJSON);
  const SENS = { strict: [5.0, 3.5], balanced: [4.5, 3.0], loose: [4.0, 2.5] };
  const cache = {};
  function setup(sens) {
    if (!cache[sens]) { const t = makeTables(...SENS[sens]); cache[sens] = { tables: t, matcher: makeMatcher(resolver, t) }; }
    return cache[sens];
  }

  function analyze(text, opts) {
    opts = Object.assign({ keyOnly: false, endOnly: false, sensitivity: 'balanced', detectSlant: true, detectMultiWord: true }, opts || {});
    const { tables, matcher } = setup(SENS[opts.sensitivity] ? opts.sensitivity : 'balanced');
    const lines = parseSong(text);
    const placed = new Map();
    for (const l of lines) if (l.kind === 'lyric') placed.set(l.index, matcher.placeLine(l));
    const lyric = lines.filter(l => l.kind === 'lyric').map(l => l.index);
    let links = [];
    lyric.forEach((li, k) => {
      const target = placed.get(li); if (!target || !target.length) return;
      const section = lines[li].section;
      const windowIdx = [];
      for (let j = Math.max(0, k - MAX_WINDOW); j < k; j++) {
        const other = lyric[j];
        if (lines[other].section === section || j >= k - LOOKBACK) windowIdx.push(other);
      }
      const window = windowIdx.flatMap(i => placed.get(i) || []);
      links = links.concat(matcher.links(window, target));
    });
    links = links.filter(l => {
      if (l.kind === 'slant' && !opts.detectSlant) return false;
      if (l.kind === 'multiWord' && !opts.detectMultiWord) return false;
      if (l.kind === 'slant' && l.a.length === 1 && l.isInternal && opts.sensitivity !== 'loose') return false;
      return true;
    });
    const out = assemble(lines, placed, links, opts, tables, matcher);
    if (opts.debug) out.links = links;
    return out;
  }

  function assemble(lines, placed, links, opts, tables, matcher) {
    const byRef = new Map();
    for (const list of placed.values()) for (const p of list) byRef.set(p.ref, p);
    let fams = groupFamilies(links, tables, byRef, matcher, opts.theta === undefined ? tables.anchor : opts.theta);
    if (opts.endOnly) {
      fams = fams.map(f => Object.assign({}, f, { members: f.members.filter(r => (byRef.get(r) ? byRef.get(r).fromEnd : Infinity) < 3) }))
        .filter(f => f.members.length >= 2);
    }
    if (opts.keyOnly) {
      const spans = new Set();
      for (const l of links) {
        if (l.a.length >= 2 && l.score >= tables.anchor + 0.5) {
          const endsLine = [l.a[l.a.length - 1], l.b[l.b.length - 1]].some(r => byRef.get(r) && byRef.get(r).fromEnd === 0);
          if (l.kind !== 'multiWord' && !endsLine) continue;
          l.a.forEach(r => spans.add(r)); l.b.forEach(r => spans.add(r));
        }
      }
      fams = fams.map(f => Object.assign({}, f, { members: f.members.filter(r => (byRef.get(r) ? byRef.get(r).fromEnd : Infinity) === 0 || spans.has(r)) }))
        .filter(f => f.members.length >= 2);
    }
    assignColors(fams, PALETTE);
    const highlights = []; const inFamily = new Set();
    for (const f of fams) for (const r of f.members) {
      const p = byRef.get(r); if (!p) continue;
      inFamily.add(r);
      highlights.push({ start: p.start, end: p.end, family: f.id, color: f.color, strength: f.strength, near: false, ref: r, line: p.line });
    }
    // near misses between nearby line endings
    const lyric = lines.filter(l => l.kind === 'lyric').map(l => l.index);
    const finals = lyric.map(li => (placed.get(li) || []).find(p => p.fromEnd === 0)).filter(Boolean);
    const near = new Set();
    finals.forEach((x, i) => {
      for (const y of finals.slice(i + 1, i + 1 + LOOKBACK)) {
        if (inFamily.has(x.ref) || inFamily.has(y.ref)) continue;
        const s = matcher.pairScore(x.options, y.options);
        if (!(s >= tables.extend && s < tables.anchor && x.wordKey !== y.wordKey)) continue;
        for (const p of [x, y]) if (!near.has(p.ref)) {
          near.add(p.ref);
          highlights.push({ start: p.start, end: p.end, family: -1, color: -1, strength: 0, near: true, ref: p.ref, line: p.line });
        }
      }
    });
    highlights.sort((a, b) => a.start - b.start);
    const lyricLines = lines.filter(l => l.kind === 'lyric');
    const words = lyricLines.reduce((a, l) => a + l.tokens.length, 0);
    const matched = fams.reduce((a, f) => a + f.members.length, 0);
    const stats = { lines: lyricLines.length, families: fams.length, density: words ? matched / words : 0 };
    const analysis = { lines, highlights, families: fams, stats };
    // The scheme looks at end rhymes only: group links whose two sides both close a line, so internal rhymes cannot bridge end families.
    const refLine = (r) => Math.floor(r / 1048576);
    const endsLine = (refs) => {
      const last = byRef.get(refs[refs.length - 1]);
      if (!last) return false;
      if (last.fromEnd === 0) return true;
      if (last.fromEnd > 2) return false;
      const tail = (placed.get(refLine(refs[refs.length - 1])) || []).filter(q => q.ref > last.ref);
      return tail.length > 0 && tail.length === last.fromEnd && tail.every(q => !stressed(q.syl.stress) || q.isFunction);
    };
    const endFams = groupFamilies(links.filter(l => endsLine(l.a) && endsLine(l.b)), tables, byRef, matcher, opts.theta === undefined ? tables.anchor : opts.theta);
    const famOfRef = new Map(); endFams.forEach((f, i) => f.members.forEach(r => famOfRef.set(r, i)));
    const lineFamily = new Map();
    for (const li of lyric) {
      // The syllable closest to the line's end that belongs to an end family carries the line's letter.
      let pick = null;
      for (const q of placed.get(li) || []) if (!q.isAdLib && q.fromEnd <= 2 && famOfRef.has(q.ref) && (!pick || q.fromEnd < pick.fromEnd)) pick = q;
      if (pick) lineFamily.set(li, famOfRef.get(pick.ref));
    }
    analysis.scheme = computeScheme(analysis, lineFamily);
    // Rhythm: each lyric line's syllables in order, with stress (0 none/unstressed, 1 primary, 2 secondary) and ad-lib flag.
    analysis.rhythm = {};
    for (const li of lyric) analysis.rhythm[li] = (placed.get(li) || []).map(q => ({ start: q.start, end: q.end, stress: q.syl.stress, adlib: !!q.adlib }));
    return analysis;
  }
  return { analyze, resolver };
}

// ---------- rhyme scheme ----------
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.split('');
function canonical(s) {
  const map = new Map();
  return s.map(c => { if (!map.has(c)) map.set(c, ALPHABET[map.size]); return map.get(c); }).join('');
}
const STANZA_FORMS = { AA: 'Couplets', AAA: 'Triplets', AAAA: 'Monorhyme', AABB: 'Paired couplets', ABAB: 'Alternate rhyme', ABBA: 'Enclosed rhyme',
  ABCB: 'Ballad stanzas', AABA: 'Rubaiyat stanzas', AABBA: 'Limerick', ABA: 'Tercets' };
function computeScheme(analysis, lineFamily) {
  const familyLetter = new Map(); let used = 0;
  const fresh = () => (used < ALPHABET.length ? ALPHABET[used++] : '?');
  const letters = new Map(); const stanzas = [[]];
  for (const line of analysis.lines) {
    if (line.kind === 'blank' || line.kind === 'header') { if (stanzas[stanzas.length - 1].length) stanzas.push([]); continue; }
    if (line.kind !== 'lyric') continue;
    let last = null;
    for (const t of line.tokens) if (!t.adlib) last = t;
    if (!last) continue;
    const best = lineFamily.has(line.index) ? { family: lineFamily.get(line.index) } : null;
    let letter;
    if (best) { if (!familyLetter.has(best.family)) familyLetter.set(best.family, fresh()); letter = familyLetter.get(best.family); }
    else letter = fresh();
    letters.set(line.index, letter);
    stanzas[stanzas.length - 1].push(letter);
  }
  const groups = stanzas.filter(s => s.length);
  const flat = groups.flat();
  let formName = null;
  if (flat.length >= 2) {
    if (flat.length === 14) {
      const c = canonical(flat);
      if (c === 'ABABCDCDEFEFGG') formName = 'Shakespearean sonnet'; else if (c.startsWith('ABBAABBA')) formName = 'Petrarchan sonnet';
    }
    if (!formName) {
      const locals = groups.map(canonical);
      if (locals.every(x => x === locals[0]) && STANZA_FORMS[locals[0]]) formName = STANZA_FORMS[locals[0]];
      else if (flat.length >= 4 && groups.every(s => s.length % 2 === 0 && s.every((c, i) => i % 2 === 1 || c === s[i + 1]))) formName = 'Couplets';
    }
  }
  let text;
  if (groups.length === 1 && groups[0].length === 14) { const s = groups[0]; text = [s.slice(0, 4), s.slice(4, 8), s.slice(8, 12), s.slice(12)].map(x => x.join('')).join(' '); }
  else text = groups.map(g => g.join('')).join(' ');
  return { letters, stanzas: groups.map(g => g.join('')), formName, text };
}

const api = { makeEngine, PALETTE };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SchemeEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
