/* Live app mockups on the home page: the Scheme rhyme engine runs in the browser. Nothing is uploaded. */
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
  };
  const ORDER = ['mask', 'woods', 'jabber'];
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let engine = null; const views = [];
  const mode = { keyOnly: true };

  function fill(h) {
    const hue = (h.color * 137.508 + 200) % 360;
    return h.near ? `background:hsla(${hue.toFixed(0)},60%,60%,.14)`
      : `background:hsla(${hue.toFixed(0)},65%,62%,.34);box-shadow:inset 0 0 0 1px hsla(${hue.toFixed(0)},45%,40%,.28)`;
  }

  function mount(root, opts) {
    const ta = root.querySelector('textarea'), back = root.querySelector('.back'), gut = root.querySelector('.gut'),
      meta = root.querySelector('.meta'), title = root.querySelector('.ntitle');
    const v = { key: opts.start, own: '' };
    function render() {
      const text = ta.value;
      if (!engine) { back.innerHTML = esc(text) + '\n'; return; }
      const r = engine.analyze(text, { keyOnly: mode.keyOnly });
      let out = '', pos = 0;
      for (const h of r.highlights.slice().sort((a, b) => a.start - b.start)) {
        if (h.start < pos) continue;
        out += esc(text.slice(pos, h.start)) + `<mark style="${fill(h)}">` + esc(text.slice(h.start, h.end)) + '</mark>';
        pos = h.end;
      }
      back.innerHTML = out + esc(text.slice(pos)) + '\n';
      if (gut) {
        let g = ''; const n = text.split('\n').length;
        for (let i = 0; i < n; i++) g += (r.scheme.letters.get(i) || '') + '\n';
        gut.textContent = g;
      }
      const f = r.stats.families;
      meta.textContent = r.stats.lines ? `${r.stats.lines} lines · ${f} rhyme ${f === 1 ? 'family' : 'families'}` + (opts.showScheme && r.scheme.text ? ` · ${r.scheme.text}` : '') : 'Type or paste anything';
    }
    // The textarea grows to its text and the editor box scrolls, so the colors and gutter can't lag behind.
    const ed = root.querySelector('.ed'), tp = root.querySelector('.tp');
    // The colored copy of the text sits in normal flow and sets the height; the textarea lies over it. Only the empty space below needs filling.
    function fit() { tp.style.minHeight = ed.clientHeight + 'px'; }
    function sync() { back.scrollLeft = ta.scrollLeft; }
    function show(key) {
      if (v.key === 'own') v.own = ta.value;
      v.key = key;
      ta.value = key === 'own' ? v.own : POEMS[key].text;
      title.textContent = key === 'own' ? 'Untitled' : POEMS[key].title;
      root.querySelectorAll('[data-k]').forEach((b) => b.setAttribute('aria-current', b.dataset.k === key));
      ed.scrollTop = 0; render(); fit(); sync();
      if (key === 'own') ta.focus({ preventScroll: true });
    }
    root.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', () => show(b.dataset.k)));
    let timer; ta.addEventListener('input', () => { fit(); clearTimeout(timer); timer = setTimeout(render, 60); });
    new ResizeObserver(fit).observe(ed);
    ta.addEventListener('scroll', sync);
    show(opts.start);
    views.push({ render });
  }

  document.querySelectorAll('.app-mac, .app-phone').forEach((el) => mount(el, { start: el.dataset.start, showScheme: el.classList.contains('app-mac') }));
  const sel = document.getElementById('mode');
  if (sel) sel.onchange = () => { mode.keyOnly = sel.value === 'key'; views.forEach((x) => x.render()); };

  Promise.all([fetch('cmudict.bin').then((r) => r.arrayBuffer()), fetch('extras.json').then((r) => r.json())])
    .then(([d, x]) => { engine = SchemeEngine.makeEngine(d, x); document.body.classList.add('ready'); views.forEach((v) => v.render()); })
    .catch(() => {});
})();
// Visitors who can't run the Mac app (Windows, Linux, phones, tablets) see the browser version as the main button.
(function () {
  const mac = /Macintosh|Mac OS X/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1);
  const cta = document.querySelector('.cta'); if (mac || !cta) return;
  const b = cta.querySelectorAll('.btn'); if (b.length < 2) return;
  b[0].classList.add('ghost'); b[1].classList.remove('ghost'); b[1].style.order = '-1';
})();
