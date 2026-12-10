/* "Try it" demo: runs the Scheme rhyme engine in the browser. Nothing is uploaded. */
(function () {
  const POEMS = {
    mask: { title: 'We Wear the Mask', by: 'Paul Laurence Dunbar, 1896', text: `We wear the mask that grins and lies,
It hides our cheeks and shades our eyes,—
This debt we pay to human guile;
With torn and bleeding hearts we smile,
And mouth with myriad subtleties.

Why should the world be over-wise,
In counting all our tears and sighs?
Nay, let them only see us, while
We wear the mask.

We smile, but, O great Christ, our cries
To thee from tortured souls arise.
We sing, but oh the clay is vile
Beneath our feet, and long the mile;
But let the world dream otherwise,
We wear the mask!` },
    woods: { title: 'Stopping by Woods', by: 'Robert Frost, 1923', text: `Whose woods these are I think I know.
His house is in the village though;
He will not see me stopping here
To watch his woods fill up with snow.

My little horse must think it queer
To stop without a farmhouse near
Between the woods and frozen lake
The darkest evening of the year.

He gives his harness bells a shake
To ask if there is some mistake.
The only other sound's the sweep
Of easy wind and downy flake.

The woods are lovely, dark and deep,
But I have promises to keep,
And miles to go before I sleep,
And miles to go before I sleep.` },
    jabber: { title: 'Jabberwocky', by: 'Lewis Carroll, 1871', text: `'Twas brillig, and the slithy toves
Did gyre and gimble in the wabe:
All mimsy were the borogoves,
And the mome raths outgrabe.

"Beware the Jabberwock, my son!
The jaws that bite, the claws that catch!
Beware the Jubjub bird, and shun
The frumious Bandersnatch!"` },
    own: { title: 'Paste your own', by: 'Type or paste anything. It stays in this tab.', text: '' }
  };
  const $ = (id) => document.getElementById(id);
  const ta = $('t-in'), back = $('t-back'), gut = $('t-gut'), stat = $('t-stat'), schemeEl = $('t-scheme'),
    tabs = $('t-tabs'), by = $('t-by'), mode = $('t-mode'), box = $('t-box');
  let engine = null, current = 'mask', keyOnly = true, own = '';
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function color(h) {
    const hue = (h.color * 137.508 + 200) % 360;
    return `hsla(${hue.toFixed(0)},70%,58%,${h.near ? 0.16 : 0.42})`;
  }

  function render() {
    const text = ta.value;
    if (!engine) { back.innerHTML = esc(text) + '\n'; return; }
    const r = engine.analyze(text, { keyOnly });
    const hs = r.highlights.slice().sort((a, b) => a.start - b.start);
    let out = '', pos = 0;
    for (const h of hs) {
      if (h.start < pos) continue;
      out += esc(text.slice(pos, h.start)) + `<mark style="background:${color(h)}">` + esc(text.slice(h.start, h.end)) + '</mark>';
      pos = h.end;
    }
    back.innerHTML = out + esc(text.slice(pos)) + '\n';
    const n = text.split('\n').length;
    let g = '';
    for (let i = 0; i < n; i++) g += ((r.scheme.letters.get(i) || '')) + '\n';
    gut.textContent = g;
    schemeEl.textContent = r.scheme.text ? r.scheme.text : '';
    $('t-form').textContent = r.scheme.formName || '';
    stat.textContent = r.stats.lines ? `${r.stats.lines} lines · ${r.stats.families} rhyme ${r.stats.families === 1 ? 'family' : 'families'}` : 'Start typing to see rhymes.';
  }
  function sync() { back.scrollTop = ta.scrollTop; back.scrollLeft = ta.scrollLeft; gut.scrollTop = ta.scrollTop; }
  function show(key) {
    if (current === 'own') own = ta.value;
    current = key;
    ta.value = key === 'own' ? own : POEMS[key].text;
    by.textContent = POEMS[key].by;
    for (const b of tabs.children) b.setAttribute('aria-selected', b.dataset.k === key);
    ta.scrollTop = 0; render();
    if (key === 'own') ta.focus();
  }
  for (const k of Object.keys(POEMS)) {
    const b = document.createElement('button'); b.dataset.k = k; b.textContent = POEMS[k].title; b.setAttribute('role', 'tab');
    b.onclick = () => show(k); tabs.appendChild(b);
  }
  let timer; ta.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 60); });
  ta.addEventListener('scroll', sync);
  mode.onchange = () => { keyOnly = mode.value === 'key'; render(); };
  show('mask');

  Promise.all([fetch('cmudict.bin').then(r => r.arrayBuffer()), fetch('extras.json').then(r => r.json())])
    .then(([d, x]) => { engine = SchemeEngine.makeEngine(d, x); box.classList.remove('loading'); render(); })
    .catch(() => { stat.textContent = 'The demo could not load. Try reloading the page.'; });
})();
