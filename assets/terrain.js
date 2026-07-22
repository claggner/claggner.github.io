/* Hero engine v4 — two hero motions, selectable via cfg.view:
   • 'platter'   : a soft-edged terrain disk that spins in an axonometric view.
   • 'landscape' : an infinite ground plane with a first-person camera slowly
                   turning its heading — true rotation about the vertical axis,
                   with a persistent horizon and no visible edges.
   Cheap additive glow (no shadowBlur); colors from CSS vars; freezes for reduced-motion. */
(function () {
  const canvas = document.getElementById("mol");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const cfg = {
    view: canvas.dataset.view || "landscape",      // 'landscape' | 'platter'
    style: canvas.dataset.style || "gentle",       // 'smooth' | 'gentle' | 'soft' | 'jagged'
    speed: parseFloat(canvas.dataset.speed || "0.5"),
    rotate: canvas.dataset.rotate !== "0",
    amp: 1.7,
  };
  const SPIN = 0.00007;   // platter spin
  const YAW = 0.00005;    // landscape heading turn
  const R = 4.0;          // platter disk radius

  let W = 0, H = 0, DPR = 1, N = 32, mob = false;
  let col = readColors();

  function rgb(hex) {
    hex = (hex || "").replace("#", "").trim();
    if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
    return [parseInt(hex.slice(0,2),16)||0, parseInt(hex.slice(2,4),16)||0, parseInt(hex.slice(4,6),16)||0];
  }
  function readColors() {
    const s = getComputedStyle(document.documentElement);
    const lo = rgb(s.getPropertyValue("--canvas-node"));
    const hi = rgb(s.getPropertyValue("--canvas-spark"));
    const midv = s.getPropertyValue("--canvas-mid").trim();
    const mid = midv ? rgb(midv) : [ (lo[0]+hi[0])/2, (lo[1]+hi[1])/2, (lo[2]+hi[2])/2 ];
    // Decide dark vs light from the ACTUAL page background (--bg luminance), not the
    // OS preference — the palette classes default the page to dark regardless of OS,
    // so matchMedia can disagree and kill the additive glow (seen in Chrome on load).
    const bgv = s.getPropertyValue("--bg").trim();
    let dark;
    if (bgv) {
      const bg = rgb(bgv);
      dark = (0.2126*bg[0] + 0.7152*bg[1] + 0.0722*bg[2]) / 255 < 0.5;
    } else {
      const attr = document.documentElement.getAttribute("data-theme");
      dark = attr ? attr === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    }
    return { lo, mid, hi, dark };
  }
  function lerp(a, b, t) { return [a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t]; }
  function ramp(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t < 0.5 ? lerp(col.lo, col.mid, t*2) : lerp(col.mid, col.hi, (t-0.5)*2); }
  function cl01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }
  function css(c, a) { return "rgba(" + (c[0]|0) + "," + (c[1]|0) + "," + (c[2]|0) + "," + a + ")"; }

  function hash2(i, j) { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); }
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf*xf*(3-2*xf), v = yf*yf*(3-2*yf);
    const a = hash2(xi,yi), b = hash2(xi+1,yi), c = hash2(xi,yi+1), d = hash2(xi+1,yi+1);
    return a + (b-a)*u + (c-a)*v + (a-b-c+d)*u*v;
  }
  function fbm(x, y) { let f=0, a=0.5, fr=1, n=0; for (let i=0;i<4;i++){ f+=a*vnoise(x*fr,y*fr); n+=a; a*=0.5; fr*=2; } return f/n; }
  function ridged(x, y) { let f=0, a=0.5, fr=1, n=0; for (let i=0;i<5;i++){ const nn=vnoise(x*fr,y*fr); let r=1-Math.abs(2*nn-1); r*=r; f+=a*r; n+=a; a*=0.5; fr*=2; } return f/n; }

  // pure height field in world coords (no time inside; motion comes from the caller)
  function fieldAt(x, z) {
    const nx = x * 0.62, nz = z * 0.62;
    const s = (fbm(nx, nz) - 0.5) * 2 * cfg.amp;
    const j = (ridged(nx, nz) - 0.42) * 2 * cfg.amp * 1.35;
    if (cfg.style === "smooth") return s;
    if (cfg.style === "jagged") return j;
    if (cfg.style === "gentle") return s * 0.85 + j * 0.22;
    return s * 0.62 + j * 0.5;
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    DPR = Math.min(window.devicePixelRatio || 1, 1.75);
    W = rect.width; H = rect.height;
    N = W < 640 ? 24 : W < 1000 ? 30 : 36;
    mob = W < 640;   // small screens: fatten edges / shrink nodes so the mesh reads balanced on high-DPI phones
    canvas.width = Math.max(1, Math.floor(W * DPR));
    canvas.height = Math.max(1, Math.floor(H * DPR));
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (reduce) draw(6000);
  }

  function begin() {
    ctx.clearRect(0, 0, W, H);
    // dark: additive glow (light accumulates). Light: plain source-over — multiply
    // "ink bleed" looked right but forced a slow compositing path (choppy); the light
    // glow is faked instead with low-alpha halos in fillNode.
    ctx.globalCompositeOperation = col.dark ? "lighter" : "source-over";
    ctx.lineCap = "round"; ctx.lineJoin = "round";
  }
  function end() { ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1; }

  function strokeEdge(p, q, alpha, lw) {
    const hh = ((p.h + q.h) / 2 + cfg.amp) / (2 * cfg.amp);
    if (mob) { alpha = Math.min(1, alpha * 1.25); lw *= 1.45; }
    ctx.strokeStyle = css(ramp(Math.pow(cl01(hh), 1.25)), alpha);
    ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(p.sx, p.sy); ctx.lineTo(q.sx, q.sy); ctx.stroke();
  }
  function fillNode(p, near, weight) {
    const hh = (p.h + cfg.amp) / (2 * cfg.amp);
    const peak = hh > 0.7;
    const color = ramp(Math.pow(cl01(hh), 1.25));
    const rad = (0.7 + near * 2.0) * (peak ? 1.5 : 1) * (mob ? 0.8 : 1);
    if (rad < 0.5) return;
    // halo: additive light bloom (dark) / soft source-over pigment bloom (light).
    // Light halos all nodes gently, peaks a bit stronger — mirrors the dark glow's
    // distributed feel without the (slow) multiply compositing.
    const haloA = col.dark ? 0.13 : (peak ? 0.16 : 0.08);
    ctx.fillStyle = css(color, haloA * weight);
    ctx.beginPath(); ctx.arc(p.sx, p.sy, rad * (col.dark ? 3.2 : 3.0), 0, 6.2832); ctx.fill();
    const core = col.dark ? [Math.min(255,color[0]+70), Math.min(255,color[1]+70), Math.min(255,color[2]+70)] : color;
    ctx.fillStyle = css(core, (col.dark ? 0.95 : 0.82) * weight);
    ctx.beginPath(); ctx.arc(p.sx, p.sy, rad, 0, 6.2832); ctx.fill();
  }

  // ---------- Rotating terrain surface (rigid yaw about the vertical axis) ----------
  // Vertices are actually rotated and re-projected, so the surface visibly turns.
  // 'platter'   = low, dramatic elevation (bold relief).
  // 'landscape' = high, near-top-down elevation + flatter relief (reads as a clean
  //               turntable of a landscape; a horizon-style first-person view can't
  //               show yaw at all — it only morphs).
  const VIEWS = {
    platter:   { DYf: 0.50, SHf: 0.15, cxF: 0.62, cyF: 0.52, sxF: 0.46, base: -0.5 },
    landscape: { DYf: 0.80, SHf: 0.11, cxF: 0.56, cyF: 0.50, sxF: 0.44, base:  0.3 },
  };

  function drawSurface(t, P) {
    begin();
    const narrow = W < 820;
    const cx = W * (narrow ? 0.5 : P.cxF), cy = H * P.cyF;
    const SX = (W * (narrow ? 0.52 : P.sxF)) / R, DY = SX * P.DYf, SH = H * P.SHf;
    const flow = t * 0.00020 * cfg.speed;
    const ang = cfg.rotate ? t * SPIN * (0.5 + 0.5 * cfg.speed) : P.base;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const g = [];
    for (let i = 0; i < N; i++) {
      const row = [];
      for (let j = 0; j < N; j++) {
        const jx = (hash2(i*1.7, j*2.3) - 0.5) * (2*R/N) * 0.6;
        const jz = (hash2(i*3.1, j*1.3) - 0.5) * (2*R/N) * 0.6;
        const bx = -R + (2*R)*(i/(N-1)) + jx, bz = -R + (2*R)*(j/(N-1)) + jz;
        const rad = Math.hypot(bx, bz);
        const e = cl01((R - rad) / (R * 0.34)), fade = e*e*(3-2*e);
        const wob = 0.3 * Math.sin(t*0.0011*cfg.speed + hash2(i,j)*6.283);
        const h = fieldAt(bx, bz - flow) + wob * 0.28;
        const wx = bx*ca - bz*sa, wz = bx*sa + bz*ca;   // rigid yaw about vertical axis
        const depthN = (wz + R) / (2*R);
        row.push({ sx: cx + wx*SX, sy: cy - wz*DY - h*SH, h, fade, depthN });
      }
      g.push(row);
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const p = g[i][j]; if (p.fade < 0.02) continue;
      const ns = []; if (j < N-1) ns.push(g[i][j+1]); if (i < N-1) ns.push(g[i+1][j]);
      for (const q of ns) { if (q.fade < 0.02) continue;
        const f = Math.min(p.fade, q.fade), dN = (p.depthN + q.depthN)/2;
        strokeEdge(p, q, (col.dark?0.6:0.5)*f*(0.4+dN*0.6), 0.7 + dN*1.1); }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const p = g[i][j]; if (p.fade < 0.04) continue;
      fillNode(p, p.depthN, p.fade * (0.4 + p.depthN*0.6));
    }
    end();
  }

  // ---------- LANDSCAPE: perspective view of a rigidly-spinning terrain patch ----------
  // The original "looking across a landscape to a horizon" angle, but the whole patch
  // rotates about its vertical axis (real geometry, so it visibly turns; side edges swing).
  function drawLandscape(t) {
    begin();
    const narrow = W < 820;
    const Rg = 5.0, camDist = 8.0, camY = 3.4;
    const F = W * (narrow ? 0.66 : 0.46), horizon = H * (narrow ? 0.18 : 0.22);
    const cx = W * (narrow ? 0.5 : 0.58);
    const flow = t * 0.00020 * cfg.speed;
    const ang = cfg.rotate ? t * SPIN * (0.5 + 0.5 * cfg.speed) : 0.6;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const g = [];
    for (let i = 0; i < N; i++) {
      const row = [];
      for (let j = 0; j < N; j++) {
        const jx = (hash2(i*1.7, j*2.3) - 0.5) * (2*Rg/N) * 0.6;
        const jz = (hash2(i*3.1, j*1.3) - 0.5) * (2*Rg/N) * 0.6;
        const bx = -Rg + (2*Rg)*(i/(N-1)) + jx, bz = -Rg + (2*Rg)*(j/(N-1)) + jz;
        const rad = Math.hypot(bx, bz);
        const e = cl01((Rg - rad) / (Rg * 0.30)), rfade = e*e*(3-2*e);
        const wob = 0.3 * Math.sin(t*0.0011*cfg.speed + hash2(i,j)*6.283);
        const h = fieldAt(bx, bz - flow) + wob * 0.28;
        const wx = bx*ca - bz*sa, wz = bx*sa + bz*ca;   // rigid yaw about vertical axis
        const depth = wz + camDist;
        const near = cl01((camDist + Rg - depth) / (2 * Rg));
        row.push({
          sx: cx + (wx / depth) * F,
          sy: horizon + ((camY - h) / depth) * F,
          h, fade: rfade, near, ok: depth > 0.6,
        });
      }
      g.push(row);
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const p = g[i][j]; if (!p.ok || p.fade < 0.02) continue;
      const ns = []; if (j < N-1) ns.push(g[i][j+1]); if (i < N-1) ns.push(g[i+1][j]);
      for (const q of ns) { if (!q.ok || q.fade < 0.02) continue;
        const f = Math.min(p.fade, q.fade), nn = (p.near + q.near)/2;
        strokeEdge(p, q, (col.dark?0.6:0.5)*f*(0.35+nn*0.65), 0.6 + nn*1.3); }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const p = g[i][j]; if (!p.ok || p.fade < 0.04) continue;
      fillNode(p, p.near, p.fade * (0.35 + p.near*0.65));
    }
    end();
  }

  function draw(t) { if (cfg.view === "landscape") drawLandscape(t); else drawSurface(t, VIEWS.platter); }

  let raf = 0;
  function loop(t) { draw(t); raf = requestAnimationFrame(loop); }
  new ResizeObserver(resize).observe(canvas);
  resize();
  if (!reduce) raf = requestAnimationFrame(loop);

  const obs = new MutationObserver(() => { col = readColors(); if (reduce) draw(6000); });
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { col = readColors(); if (reduce) draw(6000); });

  window.__hero = {
    set(o) { Object.assign(cfg, o); col = readColors(); if (reduce) draw(6000); },
    recolor() { col = readColors(); if (reduce) draw(6000); },
  };

  const hero = canvas.closest(".hero");
  if (hero && !reduce) {
    new IntersectionObserver((es) => {
      es.forEach((e) => {
        if (e.isIntersecting && !raf) raf = requestAnimationFrame(loop);
        else if (!e.isIntersecting && raf) { cancelAnimationFrame(raf); raf = 0; }
      });
    }, { threshold: 0 }).observe(hero);
  }
})();

/* Theme toggle + scroll reveal */
(function () {
  const root = document.documentElement;
  const KEY = "cl-theme";
  const saved = (function () { try { return localStorage.getItem(KEY); } catch (e) { return null; } })();
  if (saved) root.setAttribute("data-theme", saved);
  function current() { return root.getAttribute("data-theme") || "dark"; }  // site defaults to dark
  window.__toggleTheme = function () {
    const next = current() === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    try { localStorage.setItem(KEY, next); } catch (e) {}
  };
  document.querySelectorAll("[data-theme-toggle]").forEach((b) => b.addEventListener("click", window.__toggleTheme));

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const items = document.querySelectorAll(".reveal");
  if (reduce || !("IntersectionObserver" in window)) items.forEach((i) => i.classList.add("in"));
  else {
    const io = new IntersectionObserver((es) => { es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }); }, { threshold: 0.12 });
    items.forEach((i) => io.observe(i));
  }
})();
