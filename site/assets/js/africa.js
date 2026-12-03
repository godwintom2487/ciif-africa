/* CIIFA — the faceted Africa from the CIIFA logo, drawn as a field of light.
   Home hero ("hero" mode): the continent behaves like an equalizer. Each column
   of dots rises and falls; a pulse leaves Lagos every few seconds; moving the
   pointer over it "plays" the columns underneath.
   Inner pages ("ambient" mode): a quiet, slow version used as a brand echo. */
(() => {
  // Outline traced from the CIIFA mark (viewBox 0 0 171 191).
  const POLY = [[60,0],[78,0],[130,15],[159,68],[171,69],[147,110],[150,137],[117,182],[95,191],[76,142],[79,121],[60,86],[57,84],[24,90],[0,68],[6,35],[38,1]];
  const VW = 171, VH = 191;
  const LAGOS = [45, 82];               // Lagos on the Gulf of Guinea coast
  const LIME = '#90E040';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function inside(x, y) {
    let c = false;
    for (let i = 0, j = POLY.length - 1; i < POLY.length; j = i++) {
      const [xi, yi] = POLY[i], [xj, yj] = POLY[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  document.querySelectorAll('[data-africa]').forEach(init);

  function init(wrap) {
    const mode = wrap.dataset.africa === 'hero' ? 'hero' : 'ambient';
    const canvas = wrap.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const zone = wrap.closest('[data-africa-zone]') || wrap;
    let W = 0, H = 0, dpr = 1, scale = 1, ox = 0, oy = 0, step = 4, cols = [];
    let raf = 0, visible = true, last = 0;
    const t0 = performance.now();
    const pointer = { x: -9999, k: 0, target: 0 };

    function layout() {
      const r = wrap.getBoundingClientRect();
      if (!r.width || !r.height) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = r.width; H = r.height;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      scale = Math.min(W / VW, H / VH);
      ox = (W - VW * scale) / 2; oy = (H - VH * scale) / 2;
      const n = mode === 'hero' ? (W < 420 ? 34 : W < 560 ? 40 : 46) : 38;
      step = VW / n;
      cols = [];
      for (let c = 0; c < n; c++) {
        const x = (c + 0.5) * step, cells = [];
        for (let y = step / 2; y < VH; y += step) if (inside(x, y)) cells.push(y);
        if (cells.length) cols.push({ x, cells, level: 0.3, peak: 0.3, hold: 0 });
      }
      wrap.style.setProperty('--lx', (ox + LAGOS[0] * scale).toFixed(1) + 'px');
      wrap.style.setProperty('--ly', (oy + LAGOS[1] * scale).toFixed(1) + 'px');
      wrap.classList.add('is-ready');
    }

    function levelFor(col, t) {
      const u = col.x / VW;
      if (mode === 'ambient') return 0.32 + 0.18 * Math.sin(t * 0.55 + u * 6.5) + 0.08 * Math.sin(t * 1.3 + u * 17);
      let L = 0.36
        + 0.22 * Math.sin(t * 1.25 + u * 7.0) * Math.sin(t * 0.53 + u * 2.3)
        + 0.13 * Math.sin(t * 3.1 + u * 23)
        + 0.07 * Math.sin(t * 5.3 + u * 41);
      // the Lagos pulse: a wave travelling outward from Lagos every 3.4s
      const period = 3.4, ph = (t % period) / period;
      const dist = Math.abs(col.x - LAGOS[0]) / VW;
      L += 0.6 * Math.exp(-Math.pow((dist - ph * 1.25) / 0.07, 2)) * (1 - ph * 0.85);
      // pointer "plays" the columns underneath it
      if (pointer.k > 0.01) {
        const dx = (ox + col.x * scale - pointer.x) / (W * 0.11);
        L += 0.7 * pointer.k * Math.exp(-dx * dx);
      }
      return Math.max(0.04, Math.min(1, L));
    }

    function draw(now) {
      const t = (now - t0) / 1000;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      pointer.k += (pointer.target - pointer.k) * 0.08;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const s = step * scale;
      const rDim = s * 0.24, rLit = s * 0.33;
      const dim = new Path2D(), lit = new Path2D(), hot = new Path2D();

      for (const col of cols) {
        const target = levelFor(col, t);
        col.level += (target - col.level) * (mode === 'hero' ? 0.2 : 0.06);
        if (col.level > col.peak) { col.peak = col.level; col.hold = 0.45; }
        else if (col.hold > 0) col.hold -= dt;
        else col.peak = Math.max(col.level, col.peak - 0.7 * dt);

        const m = col.cells.length, cx = ox + col.x * scale;
        for (let k = 0; k < m; k++) {
          const cy = oy + col.cells[m - 1 - k] * scale;
          const f = (k + 0.5) / m;
          let path = dim, r = rDim;
          if (f < col.level) {
            if (col.level - f < 1 / m) { path = hot; r = rLit; } else { path = lit; r = rLit; }
          } else if (mode === 'hero' && Math.abs(f - col.peak) < 0.5 / m) { path = hot; r = rDim * 1.1; }
          path.moveTo(cx + r, cy);
          path.arc(cx, cy, r, 0, Math.PI * 2);
        }
      }

      if (mode === 'hero') {
        // faceted outline, like the logo mark
        ctx.beginPath();
        POLY.forEach(([x, y], i) => i ? ctx.lineTo(ox + x * scale, oy + y * scale) : ctx.moveTo(ox + x * scale, oy + y * scale));
        ctx.closePath();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(144,224,64,.3)';
        ctx.stroke();
      }
      ctx.fillStyle = mode === 'hero' ? 'rgba(144,224,64,.24)' : 'rgba(144,224,64,.20)';
      ctx.fill(dim);
      ctx.fillStyle = mode === 'hero' ? LIME : 'rgba(144,224,64,.55)';
      ctx.fill(lit);
      ctx.fillStyle = mode === 'hero' ? '#E4FFC4' : 'rgba(174,227,111,.8)';
      ctx.fill(hot);
    }

    function loop(now) {
      draw(now);
      raf = (visible && !document.hidden) ? requestAnimationFrame(loop) : 0;
    }
    function start() { if (!raf && !reduce) { last = 0; raf = requestAnimationFrame(loop); } }

    layout();
    draw(t0 + 4200);   // first frame (also the static frame for reduced motion)
    if (reduce) {
      new ResizeObserver(() => { layout(); draw(t0 + 4200); }).observe(wrap);
      return;
    }
    new ResizeObserver(() => { layout(); }).observe(wrap);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); }).observe(wrap);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) start(); });

    if (mode === 'hero') {
      zone.addEventListener('pointermove', e => {
        const r = canvas.getBoundingClientRect();
        pointer.x = e.clientX - r.left;
        const inY = e.clientY > r.top - 40 && e.clientY < r.bottom + 40;
        pointer.target = inY && pointer.x > -60 && pointer.x < r.width + 60 ? 1 : 0;
      }, { passive: true });
      zone.addEventListener('pointerleave', () => { pointer.target = 0; });
    }
    start();
  }
})();
