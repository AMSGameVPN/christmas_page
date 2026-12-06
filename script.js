/* ==========================================================================
   Téli mesék — interactive snowfall
   - Parallax snowfall on a full-screen canvas
   - Gentle wind gusts + cursor-driven wind (snow reacts to the mouse)
   - Snow accumulates & settles at the bottom of the viewport
   - Scroll-reveal for story sections
   ========================================================================== */

(function () {
  "use strict";

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ------------------------------------------------------------------ */
  /* 1. Snowfall                                                         */
  /* ------------------------------------------------------------------ */

  const canvas = document.getElementById("snow");
  const ctx = canvas.getContext("2d");

  let W = 0;          // logical width  (CSS px)
  let H = 0;          // logical height (CSS px)
  let DPR = 1;

  const COL_W = 4;              // accumulation column width (px)
  let columns = 0;              // number of accumulation columns
  let drift = null;             // Float32Array: settled snow height per column

  const MAX_DRIFT = 90;         // cap accumulated snow height (px)
  const SETTLE = 0.99995;       // per-frame compaction (slow, keeps the pile alive)
  const SPREAD = 0.12;          // how fast snow slides sideways each frame

  const flakes = [];
  let flakeCount = 0;

  const mouse = { x: -9999, y: -9999, vx: 0, vy: 0, active: false };
  let gust = 0;                 // transient wind from cursor movement
  let time = 0;                 // frame counter for wind oscillation

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    const newColumns = Math.ceil(W / COL_W) + 1;
    const oldDrift = drift;
    drift = new Float32Array(newColumns);
    if (oldDrift) {
      // Preserve the existing pile proportionally on resize
      for (let i = 0; i < newColumns; i++) {
        const src = Math.min(oldDrift.length - 1, Math.round(i * oldDrift.length / newColumns));
        drift[i] = oldDrift[src];
      }
    }
    columns = newColumns;
  }

  function spawnFlake(randomY) {
    const depth = 0.35 + Math.random() * 0.65; // 0.35 (far) .. 1 (near)
    return {
      x: Math.random() * W,
      y: randomY ? Math.random() * H : -8 - Math.random() * 40,
      r: 0.8 + depth * 2.4 + Math.random() * 0.8,
      depth,
      fall: 0.5 + depth * 1.5 + Math.random() * 0.4,
      sway: Math.random() * Math.PI * 2,
      swaySpeed: 0.004 + Math.random() * 0.012,
      swayAmp: 0.2 + depth * 0.8,
      vx: 0,
      vy: 0,
      alpha: 0.35 + depth * 0.55,
      settled: false,
    };
  }

  function buildFlakes() {
    const area = W * H;
    // Density scales with viewport area, clamped for performance
    flakeCount = Math.round(Math.min(360, Math.max(100, area / 4600)));
    if (reduceMotion) flakeCount = Math.round(flakeCount * 0.35);
    flakes.length = 0;
    for (let i = 0; i < flakeCount; i++) flakes.push(spawnFlake(true));
  }

  /* A gentle pre-existing snow bank so the pile is visible from the start
     and visibly grows as flakes land on it */
  function seedDrift() {
    const p1 = Math.random() * Math.PI * 2;
    const p2 = Math.random() * Math.PI * 2;
    for (let i = 0; i < columns; i++) {
      const x = i / columns;
      const h =
        10 +
        Math.sin(x * 6.1 + p1) * 6 +
        Math.sin(x * 13.7 + p2) * 4 +
        Math.random() * 3;
      drift[i] = Math.max(2, h);
    }
  }

  function columnAt(x) {
    const i = Math.floor(x / COL_W);
    return i < 0 ? 0 : i >= columns ? columns - 1 : i;
  }

  function land(flake) {
    const i = columnAt(flake.x);
    const amount = flake.r * 0.5;
    drift[i] = Math.min(MAX_DRIFT, drift[i] + amount);
    // Slightly raise neighbours so the pile spreads instead of spiking
    if (i > 0) drift[i - 1] = Math.min(MAX_DRIFT, drift[i - 1] + amount * 0.5);
    if (i < columns - 1) drift[i + 1] = Math.min(MAX_DRIFT, drift[i + 1] + amount * 0.5);
  }

  function updateDrift() {
    // Slow diffusion: snow slides sideways, flattening the pile over time
    for (let pass = 0; pass < 2; pass++) {
      const prev = drift[0];
      for (let i = 0; i < columns - 1; i++) {
        const flow = (drift[i] - drift[i + 1]) * SPREAD * 0.5;
        drift[i] -= flow;
        drift[i + 1] += flow;
      }
      drift[0] = prev + (drift[1] - drift[0]) * SPREAD * 0.25;
      drift[columns - 1] = drift[columns - 2] * 0.999;
    }
    // Gentle settling/compaction so the pile never grows forever
    for (let i = 0; i < columns; i++) {
      if (drift[i] > 0) drift[i] *= SETTLE;
    }
  }

  function windAt(t) {
    // Base breeze: two slow sine waves → natural-feeling gusts
    return Math.sin(t * 0.0021) * 0.55 + Math.sin(t * 0.00073 + 1.7) * 0.45;
  }

  function updateFlakes() {
    time++;
    gust *= 0.94; // cursor gusts fade out
    const wind = windAt(time) * 0.9 + gust;

    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];

      // Natural fall + sway
      f.sway += f.swaySpeed;
      f.x += wind * f.depth + Math.sin(f.sway) * f.swayAmp;
      f.y += f.fall;

      // Cursor interaction: flakes within range are pushed away and
      // carried along by the cursor's velocity
      if (mouse.active) {
        const dx = f.x - mouse.x;
        const dy = f.y - mouse.y;
        const dist2 = dx * dx + dy * dy;
        const R = 130;
        if (dist2 < R * R && dist2 > 0.01) {
          const dist = Math.sqrt(dist2);
          const force = (1 - dist / R);
          f.vx += (dx / dist) * force * 1.6 + mouse.vx * force * 0.12;
          f.vy += (dy / dist) * force * 1.2 + mouse.vy * force * 0.12;
        }
      }

      // Impulse decay
      f.vx *= 0.92;
      f.vy *= 0.92;
      f.x += f.vx;
      f.y += f.vy;

      // Horizontal wrap
      if (f.x < -12) f.x = W + 10;
      else if (f.x > W + 12) f.x = -10;

      // Ground collision → add to the snow pile
      const groundY = H - drift[columnAt(f.x)];
      if (f.y >= groundY - f.r) {
        land(f);
        // Recycle from the top
        const nf = spawnFlake(false);
        flakes[i] = nf;
      }
    }
  }

  function drawDrift() {
    // Smooth white snow bank along the bottom
    ctx.beginPath();
    ctx.moveTo(0, H);
    ctx.lineTo(0, H - drift[0]);
    for (let i = 0; i < columns - 1; i++) {
      const x0 = i * COL_W;
      const x1 = (i + 1) * COL_W;
      const y0 = H - drift[i];
      const y1 = H - drift[i + 1];
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2;
      ctx.quadraticCurveTo(x0, y0, mx, my);
    }
    ctx.lineTo(W, H - drift[columns - 1]);
    ctx.lineTo(W, H);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, H - MAX_DRIFT, 0, H);
    grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.35, "rgba(238, 244, 252, 0.9)");
    grad.addColorStop(1, "rgba(210, 224, 240, 0.85)");
    ctx.fillStyle = grad;
    ctx.fill();

    // Soft moonlit highlight on the crest
    ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  function drawFlakes() {
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      ctx.globalAlpha = f.alpha;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function frame() {
    ctx.clearRect(0, 0, W, H);
    updateFlakes();
    updateDrift();
    drawFlakes();
    drawDrift();
    requestAnimationFrame(frame);
  }

  /* Static fallback for reduced motion: a gentle settled pile, no animation */
  function staticScene() {
    for (let i = 0; i < 40; i++) {
      const f = spawnFlake(false);
      f.y = H - Math.random() * 20;
      land(f);
    }
    ctx.clearRect(0, 0, W, H);
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      ctx.globalAlpha = f.alpha * 0.7;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    drawDrift();
  }

  /* ---------------- Cursor & lifecycle ---------------- */

  window.addEventListener("pointermove", function (e) {
    const nx = e.clientX;
    const ny = e.clientY;
    if (mouse.active) {
      mouse.vx = nx - mouse.x;
      mouse.vy = ny - mouse.y;
      // Fast horizontal movement creates a gust
      gust = Math.max(-3.5, Math.min(3.5, gust + mouse.vx * 0.012));
    }
    mouse.x = nx;
    mouse.y = ny;
    mouse.active = true;
  }, { passive: true });

  window.addEventListener("pointerleave", function () {
    mouse.active = false;
    mouse.vx = 0;
    mouse.vy = 0;
  });

  let resizeTimer = null;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resize();
      buildFlakes();
      if (reduceMotion) staticScene();
    }, 150);
  });

  // Pause the loop when the tab is hidden to save battery
  let running = false;
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      running = false;
    } else if (!running && !reduceMotion) {
      running = true;
      requestAnimationFrame(frame);
    }
  });

  /* ------------------------------------------------------------------ */
  /* 2. Scroll reveal                                                    */
  /* ------------------------------------------------------------------ */

  const revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && !reduceMotion) {
    const io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.15, rootMargin: "0px 0px -40px 0px" }
    );
    revealEls.forEach(function (el) { io.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add("is-visible"); });
  }

  /* ------------------------------------------------------------------ */
  /* 3. Boot                                                             */
  /* ------------------------------------------------------------------ */

  resize();
  seedDrift();
  buildFlakes();

  if (reduceMotion) {
    staticScene();
  } else {
    running = true;
    requestAnimationFrame(frame);
  }
})();