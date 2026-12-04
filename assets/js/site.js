/* CIIFA — shared site behaviour: nav, mobile menu, reveals, counters,
   rotating headline word, programme index, form submit state. */
(() => {
  const d = document;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* nav: transparent over the hero, solid once you scroll */
  const nav = d.querySelector('.nav');
  const onScroll = () => nav && nav.classList.toggle('is-solid', window.scrollY > 24);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* mobile menu */
  const toggle = d.querySelector('.nav__toggle');
  const menu = d.getElementById('menu');
  const setMenu = open => {
    if (!toggle || !menu) return;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    menu.classList.toggle('is-open', open);
    menu.setAttribute('aria-hidden', String(!open));
    if ('inert' in menu) menu.inert = !open;
    d.body.classList.toggle('menu-open', open);
    nav.classList.toggle('menu-active', open);
  };
  if (menu && 'inert' in menu) menu.inert = true;
  toggle && toggle.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
  menu && menu.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });
  d.addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });
  window.matchMedia('(min-width: 921px)').addEventListener('change', e => { if (e.matches) setMenu(false); });

  /* reveal on scroll */
  const revealables = d.querySelectorAll('[data-reveal], .path');
  if ('IntersectionObserver' in window && !reduce) {
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    revealables.forEach(el => io.observe(el));
  } else {
    revealables.forEach(el => el.classList.add('is-in'));
  }

  /* count-up numbers (the HTML already holds the final value) */
  const fmt = n => n.toLocaleString('en-US');
  const counters = d.querySelectorAll('[data-count]');
  if (counters.length && 'IntersectionObserver' in window && !reduce) {
    const co = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        co.unobserve(e.target);
        const el = e.target, end = +el.dataset.count, numEl = el.querySelector('.n') || el;
        const t0 = performance.now(), dur = 1600;
        const tick = now => {
          const p = Math.min(1, (now - t0) / dur), eased = 1 - Math.pow(1 - p, 4);
          numEl.textContent = fmt(Math.round(end * eased));
          if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    }, { threshold: 0.5 });
    counters.forEach(el => co.observe(el));
  }

  /* rotating word in the home headline */
  const rot = d.querySelector('.rot');
  if (rot) {
    const words = [...rot.children];
    let i = Math.max(0, words.findIndex(w => w.classList.contains('is-active')));
    // when the word sits inline, size its slot to the current word so the rest of the line glides
    // a shorter next word: wait until the old word has slid away, then tighten the line;
    // a longer one: open the slot straight away
    const fit = flip => {
      if (getComputedStyle(rot).display !== 'inline-grid') { rot.style.width = ''; return; }
      const target = words[i].offsetWidth + (parseFloat(getComputedStyle(rot).paddingRight) || 0);
      rot.style.transitionDelay = flip && target < rot.getBoundingClientRect().width ? '.45s' : '0s';
      rot.style.width = target + 'px';
    };
    fit();
    if (d.fonts && d.fonts.ready) d.fonts.ready.then(() => fit());
    window.addEventListener('resize', () => fit());
    if (!reduce) setInterval(() => {
      if (document.hidden) return;
      const prev = words[i];
      prev.classList.remove('is-active');
      prev.classList.add('is-leaving');
      setTimeout(() => prev.classList.remove('is-leaving'), 750);
      i = (i + 1) % words.length;
      words[i].classList.add('is-active');
      fit(true);
    }, 2600);
  }

  /* programmes: highlight the section you're reading */
  const idx = d.querySelectorAll('.prog-index a');
  if (idx.length && 'IntersectionObserver' in window) {
    const map = new Map([...idx].map(a => [a.getAttribute('href').slice(1), a]));
    const po = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        idx.forEach(a => a.classList.remove('is-current'));
        const a = map.get(e.target.id); a && a.classList.add('is-current');
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    d.querySelectorAll('.prog[id]').forEach(s => po.observe(s));
  }

  /* forms: show a sending state so people don't double-submit */
  d.querySelectorAll('form.form').forEach(f => f.addEventListener('submit', () => {
    const b = f.querySelector('button[type="submit"]');
    if (b) { b.disabled = true; b.querySelector('span') && (b.querySelector('span').textContent = 'Sending…'); }
  }));

  window.addEventListener('pageshow', () => d.querySelectorAll('form.form button[type="submit"]').forEach(b => {
    b.disabled = false; const t = b.querySelector('span'); if (t && t.dataset.label) t.textContent = t.dataset.label;
  }));
  d.querySelectorAll('form.form button[type="submit"] span').forEach(t => { t.dataset.label = t.textContent; });

  /* contact form: preselect the topic from links like contact.html?topic=partnership#write */
  const topicSel = d.querySelector('select[name="topic"]');
  const topicKey = new URLSearchParams(location.search).get('topic');
  const TOPICS = { partnership: 'Partnership or sponsorship', safehouse: 'Booking the SafeHouse', fooddays: 'Food Days', programme: 'A programme', investors: 'The Investors Session', press: 'Press / media' };
  if (topicSel && TOPICS[topicKey]) [...topicSel.options].forEach(o => { if (o.text === TOPICS[topicKey]) o.selected = true; });

  d.querySelectorAll('[data-year]').forEach(el => { el.textContent = new Date().getFullYear(); });
})();
