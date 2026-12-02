(() => {
  "use strict";

  const CONFIG = {
    gravity: 2300,
    jumpVelocity: 830,
    // Tapping gives the full jump. Holding adds only a small extra lift, capped
    // by holdMaxRise, so the height stays predictable.
    jumpCut: 1,
    holdTime: 1,
    jumpBoost: 700,
    holdMaxRise: 26,
    startSpeed: 330,
    maxSpeed: 720,
    // Score at which the run is ~63% of the way to maxSpeed.
    speedScoreScale: 420,
    dayDuration: 60,
    sunsetDuration: 40,
    nightDuration: 50,
    distanceRate: 1.2,
    orbPoints: 25,
    particlePoolSize: 80,
    // Seconds between obstacle groups at the current speed.
    gapBase: 1.35,
    gapJitter: 0.5,
    minGap: 0.95,
    hitboxShrink: 0.72,
  };

  const canvas = document.querySelector("#scene");
  const ctx = canvas.getContext("2d", { alpha: false });
  const ui = {
    title: document.querySelector("#titleScreen"),
    pause: document.querySelector("#pauseScreen"),
    over: document.querySelector("#overScreen"),
    score: document.querySelector("#score"),
    orbs: document.querySelector("#orbs"),
    best: document.querySelector("#best"),
    finalScore: document.querySelector("#finalScore"),
    finalOrbs: document.querySelector("#finalOrbs"),
    bestScore: document.querySelector("#bestScore"),
    pauseButton: document.querySelector("#pauseButton"),
    soundButton: document.querySelector("#soundButton"),
  };

  const palettes = {
    day: {
      skyTop: [74, 165, 232],
      skyMid: [141, 212, 243],
      skyLow: [221, 246, 252],
      sea: [28, 126, 168],
      seaDeep: [9, 62, 102],
      hillFar: [126, 196, 190],
      hillNear: [74, 156, 122],
      cloud: [255, 255, 255],
      cloudShade: [186, 214, 234],
      sun: [255, 244, 186],
      deck: "#5b6470",
      deckLow: "#3c434d",
    },
    sunset: {
      skyTop: [86, 103, 176],
      skyMid: [233, 132, 132],
      skyLow: [255, 202, 148],
      sea: [52, 112, 152],
      seaDeep: [25, 54, 96],
      hillFar: [148, 146, 178],
      hillNear: [92, 106, 128],
      cloud: [255, 232, 218],
      cloudShade: [222, 152, 156],
      sun: [255, 190, 112],
      deck: "#4a4c5c",
      deckLow: "#31333f",
    },
    night: {
      skyTop: [14, 22, 54],
      skyMid: [42, 52, 96],
      skyLow: [96, 96, 146],
      sea: [22, 46, 84],
      seaDeep: [8, 16, 38],
      hillFar: [44, 58, 88],
      hillNear: [30, 42, 60],
      cloud: [126, 142, 180],
      cloudShade: [74, 86, 122],
      sun: [232, 242, 255],
      deck: "#343a48",
      deckLow: "#21242e",
    },
  };

  // Which fraction of the day cycle a run starts at. ?time=night is handy for QA.
  function phaseStart() {
    const wanted = new URLSearchParams(location.search).get("time");
    if (wanted === "sunset") return 0.55;
    if (wanted === "night") return 0.78;
    return 0;
  }
  function phaseLength() {
    return CONFIG.dayDuration + CONFIG.sunsetDuration + CONFIG.nightDuration;
  }

  const state = {
    mode: "title",
    width: 0,
    height: 0,
    dpr: 1,
    elapsed: 0,
    runTime: 0,
    // Optional clock offset: ?time=night|sunset|day (and hotkey via config) for QA.
    clock: phaseStart() * phaseLength(),
    world: 0,
    score: 0,
    orbs: 0,
    best: loadBest(),
    speed: CONFIG.startSpeed,
    lastTime: 0,
    shake: 0,
    muted: loadMuted(),
    audio: null,
    debug: /[?&]debug\b/.test(location.search),
    player: {
      y: 0,
      vy: 0,
      onGround: true,
      run: 0,
      squash: 1,
      jumping: false,
      buffer: 0,
      hold: 0,
      peakY: 0,
      step: 0,
    },
    obstacles: [],
    pickups: [],
    clouds: [],
    stars: [],
    nextSpawnIn: 0,
    particles: Array.from({ length: CONFIG.particlePoolSize }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      size: 2,
      color: "#fff",
    })),
  };

  // Single source of truth for obstacle geometry: drawing and collision share it.
  const OBSTACLE = {
    crate: { halfW: 30, height: 60 },
    cone: { halfW: 20, height: 70 },
    rock: { halfW: 31, height: 50 },
  };

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, t) => {
    const x = clamp((t - a) / (b - a), 0, 1);
    return x * x * (3 - 2 * x);
  };
  const rand = (min, max) => min + Math.random() * (max - min);
  const rgba = (rgb, alpha = 1) =>
    `rgba(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0},${alpha})`;
  const mixColor = (a, b, amount) =>
    a.map((v, i) => lerp(v, b[i], amount));
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  // Stable pseudo-random in [0,1): deterministic per index, no per-frame state.
  const hash = (n) => {
    let x = (n | 0) * 374761393 + 668265263;
    x = (x ^ (x >>> 13)) * 1274126177;
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  };

  function loadBest() {
    try {
      return Math.max(
        0,
        Number(localStorage.getItem("homebound-best")) || 0,
      );
    } catch {
      return 0;
    }
  }
  function saveBest(value) {
    try {
      localStorage.setItem("homebound-best", String(value));
    } catch {
      /* storage is optional */
    }
  }
  // Sound is ON by default; the player can switch it off and that choice sticks.
  function loadMuted() {
    try {
      return localStorage.getItem("homebound-muted") === "1";
    } catch {
      return false;
    }
  }
  function saveMuted(value) {
    try {
      localStorage.setItem("homebound-muted", value ? "1" : "0");
    } catch {
      /* storage is optional */
    }
  }

  // The bridge surface: actors stand on the far edge of the deck, inside the road
  // area, so they are clearly ON the bridge rather than over the sea.
  // ONE source of truth for the bridge surface. The sea ends and the road begins
  // exactly here, and every actor is drawn standing on this same line.
  // The road surface. Actors, orbs and obstacles all stand on this line, and the
  // bridge is drawn starting here, so nothing can ever float above the road.
  // Horizons, from far to near. The bridge starts at the foot of the water and
  // covers everything below it, so actors can never be drawn over the sea.
  // Open sea fills the middle of the screen and the road is a low band in front,
  // like running along a bridge with the ocean all around.
  const HORIZON_RATIO = 0.4; // distant horizon line
  const WATER_RATIO = 0.7; // the sea runs all the way down to here
  // The road starts where the sea ends, and the deck's concrete edge is drawn a
  // little ABOVE this line (in the sea), so the kerb never slices the runner.
  const ROAD_RATIO = 0.7;
  // Actors stand INSIDE the road, fully below the kerb line, so no part of the
  // sprite ever overlaps the sea. Must exceed the alien's drawn height (~0.83 ×
  // alienSize) or its head pokes out over the water.
  const FOOT_INSET = 46; // px the feet rest below the kerb line
  const deckY = () => state.height * ROAD_RATIO;
  const unit = () => clamp(state.height / 720, 0.6, 1.4);
  // Where feet actually rest: THE ground line used by physics, collision and art.
  const footY = () => deckY() + FOOT_INSET * unit();
  const waterY = () => state.height * WATER_RATIO;
  const horizonY = () => state.height * HORIZON_RATIO;
  const alienX = () => state.width * 0.18;
  const alienSize = () => 122 * unit();

  function resize() {
    const rect = canvas.getBoundingClientRect();
    state.width = Math.max(1, rect.width);
    state.height = Math.max(1, rect.height);
    state.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(state.width * state.dpr);
    canvas.height = Math.round(state.height * state.dpr);
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    seedSky();
    if (state.mode === "title" || state.player.onGround) {
      // Snap to the real ground line (deck + inset), so a resize never makes the
      // alien fall 26px and fire a phantom landing on the next frame.
      state.player.y = footY();
      state.player.vy = 0;
    }
  }
  function seedSky() {
    state.stars = Array.from(
      { length: Math.floor(state.width / 20) },
      () => ({
        x: Math.random() * state.width,
        y: Math.random() * state.height * 0.5,
        r: rand(0.7, 1.6),
        twinkle: rand(0, 7),
      }),
    );
    // Even slots across a wide virtual band, so clouds read as scattered sky.
    const CLOUD_SLOTS = 6;
    state.clouds = Array.from({ length: CLOUD_SLOTS }, (_, i) => {
      const depth = (i % 3) / 2; // 0 = far/high/small, 1 = near/low/large
      return {
        x: (i / CLOUD_SLOTS + rand(0.02, 0.12)) * state.width * 1.6,
        y: rand(0.07, 0.13) * state.height + depth * state.height * 0.13,
        s: 0.62 + depth * 0.55 + rand(-0.06, 0.06),
        speed: 5 + depth * 14 + rand(0, 3),
      };
    });
  }

  // ---- Sky, sea and hills ----
  function palette() {
    const total =
      CONFIG.dayDuration + CONFIG.sunsetDuration + CONFIG.nightDuration;
    const t = state.clock % total;
    const dayEnd = CONFIG.dayDuration,
      sunsetEnd = dayEnd + CONFIG.sunsetDuration;
    let a, b, f;
    if (t < dayEnd) {
      a = palettes.day;
      b = palettes.sunset;
      f = smooth(dayEnd * 0.6, dayEnd, t);
    } else if (t < sunsetEnd) {
      a = palettes.sunset;
      b = palettes.night;
      f = smooth(dayEnd + 3, sunsetEnd, t);
    } else {
      a = palettes.night;
      b = palettes.day;
      f = smooth(sunsetEnd + 8, total, t);
    }
    const out = {};
    for (const key of [
      "skyTop",
      "skyMid",
      "skyLow",
      "sea",
      "seaDeep",
      "hillFar",
      "hillNear",
      "cloud",
      "cloudShade",
      "sun",
    ])
      out[key] = mixColor(a[key], b[key], f);
    out.deck = mixColor(hexToRgb(a.deck), hexToRgb(b.deck), f);
    out.deckLow = mixColor(hexToRgb(a.deckLow), hexToRgb(b.deckLow), f);
    out.starAlpha =
      smooth(dayEnd * 0.75, sunsetEnd, t) *
      (t < sunsetEnd ? 1 : 1 - smooth(total - 6, total, t));
    out.isNight =
      t > dayEnd + CONFIG.sunsetDuration * 0.55 && t < total - 3;
    return out;
  }
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // A cumulus cloud: a flat shaded base, a fan of overlapping puffs for the crown,
  // and a cool underside. Built from a fixed puff table so the silhouette is stable
  // and reads as a cloud at any size.
  const CLOUD_PUFFS = [
    // [dx, dy, radius, shadeWeight] — centred on the base midpoint
    [-1.35, -0.1, 0.5, 0.9],
    [-0.85, -0.42, 0.72, 0.45],
    [-0.2, -0.68, 0.92, 0.15],
    [0.5, -0.52, 0.8, 0.3],
    [1.15, -0.16, 0.6, 0.7],
    [1.6, 0.02, 0.4, 1],
    [-0.2, -0.2, 0.95, 0.1],
  ];
  function cloudPath(cx, cy, s) {
    ctx.beginPath();
    for (const [dx, dy, rr] of CLOUD_PUFFS) {
      ctx.moveTo(cx + dx * s + rr * s, cy + dy * s);
      ctx.arc(cx + dx * s, cy + dy * s, rr * s, 0, Math.PI * 2);
    }
  }
  function drawCloud(cx, cy, scale, p) {
    const s = scale * 30;
    // Soft contact shadow on the underside of the cloud.
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = rgba(p.cloudShade);
    ctx.beginPath();
    ctx.ellipse(cx, cy + s * 0.1, s * 1.75, s * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Body: vertical gradient from bright crown to cool, shaded base.
    const body = ctx.createLinearGradient(
      cx,
      cy - s * 1.5,
      cx,
      cy + s * 0.35,
    );
    body.addColorStop(0, rgba(mixColor(p.cloud, [255, 255, 255], 0.6), 0.98));
    body.addColorStop(0.55, rgba(p.cloud, 0.96));
    body.addColorStop(1, rgba(p.cloudShade, 0.94));
    ctx.fillStyle = body;
    cloudPath(cx, cy, s);
    ctx.fill();

    // Flat base: a soft rounded strip, so the cloud sits instead of floating.
    ctx.fillStyle = rgba(p.cloudShade, 0.55);
    ctx.beginPath();
    ctx.ellipse(cx, cy + s * 0.16, s * 1.28, s * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();

    // Sunlit rim along the top of the crown, clipped to the cloud shape itself
    // (no canvas-wide composite mode, which would erase everything else).
    ctx.save();
    cloudPath(cx, cy, s);
    ctx.clip();
    const rim = ctx.createLinearGradient(cx, cy - s * 1.62, cx, cy - s * 0.3);
    rim.addColorStop(0, rgba([255, 255, 255], 0.55));
    rim.addColorStop(1, rgba([255, 255, 255], 0));
    ctx.fillStyle = rim;
    ctx.fillRect(cx - s * 2.4, cy - s * 1.8, s * 4.8, s * 1.6);
    ctx.restore();
  }

  function drawSky(p) {
    const w = state.width,
      h = state.height,
      horizon = horizonY();
    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, rgba(p.skyTop));
    sky.addColorStop(0.58, rgba(p.skyMid));
    sky.addColorStop(1, rgba(p.skyLow));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, horizon);
    // Horizon haze: a warm band where sky meets water, which reads as distance.
    const haze = ctx.createLinearGradient(0, horizon - h * 0.16, 0, horizon);
    haze.addColorStop(0, rgba(p.skyLow, 0));
    haze.addColorStop(1, rgba(mixColor(p.skyLow, p.sun, 0.22), 0.85));
    ctx.fillStyle = haze;
    ctx.fillRect(0, horizon - h * 0.16, w, h * 0.16);

    if (p.starAlpha > 0.02) {
      ctx.fillStyle = "#f4f9ff";
      for (const star of state.stars) {
        ctx.globalAlpha =
          p.starAlpha *
          (0.4 + 0.6 * Math.sin(state.elapsed * 1.6 + star.twinkle));
        ctx.fillRect(star.x, star.y, star.r, star.r);
      }
      ctx.globalAlpha = 1;
    }

    // Sun sinks at dusk; the moon rises to replace it.
    const cycle =
      state.clock %
      (CONFIG.dayDuration + CONFIG.sunsetDuration + CONFIG.nightDuration);
    const dusk = smooth(
      CONFIG.dayDuration * 0.5,
      CONFIG.dayDuration + 12,
      cycle,
    );
    const r = Math.min(w, h) * 0.05;
    // Sun and moon keep clear of the HUD pill in the top-right corner.
    const sunX = w * 0.56 - dusk * 0.22 * w;
    const sunY = h * (0.13 + dusk * 0.2);
    const sunAlpha = 1 - smooth(0.55, 1, dusk);
    if (sunAlpha > 0.01) {
      ctx.globalAlpha = sunAlpha;
      const halo = ctx.createRadialGradient(sunX, sunY, r * 0.4, sunX, sunY, r * 3.4);
      halo.addColorStop(0, rgba(p.sun, 0.55));
      halo.addColorStop(0.45, rgba(p.sun, 0.16));
      halo.addColorStop(1, rgba(p.sun, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(sunX, sunY, r * 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rgba(mixColor(p.sun, [255, 255, 255], 0.45));
      ctx.beginPath();
      ctx.arc(sunX, sunY, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const moonAlpha = smooth(0.55, 0.9, dusk);
    if (moonAlpha > 0.01) {
      ctx.globalAlpha = moonAlpha;
      const mGlow = ctx.createRadialGradient(
        w * 0.56,
        h * 0.15,
        r * 0.3,
        w * 0.56,
        h * 0.15,
        r * 2.6,
      );
      mGlow.addColorStop(0, "rgba(226,238,255,.4)");
      mGlow.addColorStop(1, "rgba(226,238,255,0)");
      ctx.fillStyle = mGlow;
      ctx.beginPath();
      ctx.arc(w * 0.56, h * 0.15, r * 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#eef4ff";
      ctx.beginPath();
      ctx.arc(w * 0.56, h * 0.15, r * 0.78, 0, Math.PI * 2);
      ctx.fill();
      // A soft crescent bite, so the moon is not just a white circle.
      ctx.globalCompositeOperation = "destination-out";
      ctx.beginPath();
      ctx.arc(w * 0.56 + r * 0.34, h * 0.15 - r * 0.14, r * 0.66, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }

    // Clouds are drawn back-to-front so each puff overlaps cleanly.
    for (const cloud of state.clouds) {
      const span = w + 520;
      const cx = (((cloud.x % span) + span) % span) - 260;
      drawCloud(cx, cloud.y, cloud.s, p);
    }
  }

  function drawHills(p) {
    const w = state.width,
      h = state.height,
      base = horizonY() - 1;
    // Two ridges resting exactly on the water line: one pale and distant,
    // one darker and nearer. No gap, so no strip of sky shows through.
    const bands = [
      { color: p.hillFar, amp: h * 0.052, period: 620, speed: 0.05, alpha: 0.72 },
      { color: p.hillNear, amp: h * 0.034, period: 400, speed: 0.11, alpha: 1 },
    ];
    for (const [i, band] of bands.entries()) {
      const topY = base + 2 - band.amp * 1.5;
      if (i === 0) {
        // Far ridge: faded and blended into the horizon haze.
        ctx.globalAlpha = band.alpha * 0.85;
        ctx.fillStyle = rgba(mixColor(band.color, p.skyLow, 0.45));
      } else {
        const hill = ctx.createLinearGradient(0, topY, 0, base + 2);
        hill.addColorStop(0, rgba(mixColor(band.color, p.skyLow, 0.28)));
        hill.addColorStop(0.55, rgba(band.color));
        hill.addColorStop(1, rgba(mixColor(band.color, [10, 28, 24], 0.35)));
        ctx.fillStyle = hill;
      }
      // Each ridge has an atmospheric haze band above it, so the far one recedes.
      if (i === 0) {
        const haze = ctx.createLinearGradient(0, base - band.amp * 1.4, 0, base + 2);
        haze.addColorStop(0, rgba(mixColor(band.color, p.skyLow, 0.85), 0));
        haze.addColorStop(1, rgba(mixColor(band.color, p.skyLow, 0.85), 0.5));
        ctx.fillStyle = haze;
        ctx.fillRect(0, base - band.amp * 1.4, w, band.amp * 1.4 + 2);
        ctx.fillStyle = rgba(band.color, band.alpha);
      }
      ctx.beginPath();
      ctx.moveTo(0, base + 2);
      for (let x = 0; x <= w + band.period; x += 12) {
        const phase = (x + state.world * band.speed) * (Math.PI * 2) / band.period;
        // Two sines: the main swell plus a smaller ripple keeps the skyline organic.
        const wave =
          0.5 +
          0.34 * Math.sin(phase) +
          0.16 * Math.sin(phase * 2.7 + (i ? 1.9 : 0.4));
        ctx.lineTo(x, base + 2 - band.amp * (0.2 + 0.8 * clamp(wave, 0, 1)));
      }
      ctx.lineTo(w + band.period, base + 2);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function drawSea(p) {
    const w = state.width,
      h = state.height,
      u = unit(),
      top = horizonY(),
      bottom = waterY();
    const sea = ctx.createLinearGradient(0, top, 0, bottom);
    sea.addColorStop(0, rgba(mixColor(p.sea, p.skyLow, 0.62)));
    sea.addColorStop(0.14, rgba(mixColor(p.sea, [120, 210, 235], 0.3)));
    sea.addColorStop(0.46, rgba(p.sea));
    sea.addColorStop(0.8, rgba(mixColor(p.sea, p.seaDeep, 0.6)));
    sea.addColorStop(1, rgba(p.seaDeep));
    ctx.fillStyle = sea;
    ctx.fillRect(0, top, w, bottom - top);
    // Sun glitter path: a warm reflection column under the sun (or moon), which
    // is what makes a flat sea colour suddenly read as water.
    const glowX = w * 0.56;
    const glitter = ctx.createRadialGradient(
      glowX,
      top,
      0,
      glowX,
      top,
      Math.max(w * 0.3, (bottom - top) * 1.1),
    );
    glitter.addColorStop(0, rgba(p.sun, p.isNight ? 0.1 : 0.3));
    glitter.addColorStop(1, rgba(p.sun, 0));
    ctx.fillStyle = glitter;
    ctx.fillRect(0, top, w, bottom - top);
    // Light reflected off the water: ONE soft vertical glow plus a handful of
    // tiny sparkles. Drawing flecks in a column always ended up reading as a
    // staircase, so the column is a continuous gradient and the flecks are few.
    const glintX = w * 0.56;
    const glintH = bottom - top;
    // Sun path on the water: a soft radial pool, squashed vertically. A trapezoid
    // always showed its straight edges as a cone of light; an ellipse blended into
    // the water reads as reflected light instead.
    ctx.save();
    ctx.translate(glintX, top + glintH * 0.42);
    ctx.scale(1, (glintH * 0.95) / (w * 0.2));
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.2);
    pool.addColorStop(0, rgba(p.sun, p.isNight ? 0.17 : 0.32));
    pool.addColorStop(0.45, rgba(p.sun, p.isNight ? 0.08 : 0.15));
    pool.addColorStop(1, rgba(p.sun, 0));
    ctx.fillStyle = pool;
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = rgba(mixColor(p.sun, [255, 255, 255], 0.65));
    for (let i = 0; i < 26; i++) {
      const a = hash(i), b = hash(i + 300), c = hash(i + 600);
      const depth = Math.sqrt(a); // bias slightly toward the near water
      const gy = top + 8 + depth * glintH * 0.86;
      const gx =
        glintX +
        (b - 0.5) * (w * 0.03 + depth * w * 0.26) +
        Math.sin(state.elapsed * (1 + depth * 1.2) + i * 2.1) * (2 + depth * 8);
      ctx.globalAlpha = (p.isNight ? 0.08 : 0.14) * (0.4 + c * 0.6) * (1 - depth * 0.3);
      ctx.beginPath();
      ctx.ellipse(gx, gy, 1.4 + depth * 4.5, 0.7 + depth * 0.7, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = rgba(mixColor(p.sea, [255, 255, 255], 0.6), 0.5);
    ctx.fillRect(0, top, w, 2);
    ctx.fillStyle = "rgba(255,255,255,.32)";
    ctx.fillRect(0, top - 1, w, 1);

    // Long, very faint swells: horizontal strokes that get wider and more spaced
    // toward the camera. They give the water a surface instead of a flat fill.
    ctx.save();
    ctx.strokeStyle = rgba(mixColor(p.sea, [255, 255, 255], 0.5), 0.16);
    for (let i = 0; i < 26; i++) {
      const k = i / 26;
      const wy = top + 8 + k * k * (bottom - top) * 0.92;
      const amp = 0.6 + k * 2.4;
      const len = 26 + k * 120;
      const drift = state.world * (0.25 + k * 0.9);
      const x0 = ((i * 137 + drift) % (w + len)) - len;
      ctx.lineWidth = 0.7 + k * 1.6;
      ctx.beginPath();
      ctx.moveTo(x0, wy);
      ctx.quadraticCurveTo(x0 + len * 0.5, wy - amp, x0 + len, wy);
      ctx.stroke();
    }
    ctx.restore();

    // Sparse glints: enough to read as water, quiet enough not to distract.
    ctx.fillStyle = rgba(
      mixColor(p.sun, [255, 255, 255], 0.35),
      p.isNight ? 0.12 : 0.24,
    );
    const span = Math.max(8, bottom - top - 12);
    for (let i = 0; i < 44; i++) {
      const row = (i * 17) % span;
      // Nearer rows are longer and move faster, which sells the depth.
      const depth = row / span;
      const x = ((i * 83 + state.world * (0.12 + depth * 0.35)) % (w + 60)) - 30;
      ctx.globalAlpha = 0.35 + depth * 0.45;
      ctx.fillRect(x, top + 6 + row, 9 + depth * 26 + (i % 4) * 5, 1.5 + depth);
    }
    ctx.globalAlpha = 1;
    // A few small boats far out: they sell the scale of the open sea.
    ctx.fillStyle = rgba(mixColor(p.sea, [12, 26, 40], 0.65), 0.55);
    for (let i = 0; i < 4; i++) {
      const bx = ((i * 431 + state.world * (0.03 + i * 0.012)) % (w + 160)) - 80;
      const by = top + (bottom - top) * (0.16 + i * 0.045);
      const bs = (5 + i * 2) * u;
      ctx.beginPath();
      ctx.moveTo(bx - bs, by);
      ctx.lineTo(bx + bs, by);
      ctx.lineTo(bx + bs * 0.6, by + bs * 0.42);
      ctx.lineTo(bx - bs * 0.6, by + bs * 0.42);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(bx - bs * 0.05, by - bs * 0.95, bs * 0.1, bs * 0.95);
    }
  }

  // ---- Bridge ----
  // Cached so the per-frame gradient work stays flat (vignette is the big one).
  let vignetteCache = { w: 0, h: 0, grad: null };
  function vignette() {
    const w = state.width,
      h = state.height;
    if (vignetteCache.w === w && vignetteCache.h === h)
      return vignetteCache.grad;
    const g = ctx.createRadialGradient(
      w * 0.5,
      h * 0.46,
      Math.min(w, h) * 0.32,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.78,
    );
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.72, "rgba(6,14,26,.10)");
    g.addColorStop(1, "rgba(4,10,20,.34)");
    vignetteCache = { w, h, grad: g };
    return g;
  }

  function drawDeck(p) {
    const w = state.width,
      h = state.height,
      top = deckY(),
      u = unit();
    // The bridge edge: a light concrete kerb wall, then the road. A soft shadow
    // cast on the water just above it makes the deck read as raised over the sea.
    const edgeH = 7 * u;
    // 1) Shadow falling on the water, so the deck looks like it juts out above it.
    const edgeShadow = ctx.createLinearGradient(
      0,
      top - edgeH - 26 * u,
      0,
      top - edgeH,
    );
    edgeShadow.addColorStop(0, "rgba(6,20,36,0)");
    edgeShadow.addColorStop(1, "rgba(6,20,36,.35)");
    ctx.fillStyle = edgeShadow;
    ctx.fillRect(0, top - edgeH - 26 * u, w, 26 * u);
    // 2) The kerb wall itself: light concrete, catching the sky.
    ctx.fillStyle = p.isNight ? "#3a4150" : "#8a939c";
    ctx.fillRect(0, top - edgeH, w, edgeH);
    ctx.fillStyle = p.isNight
      ? "rgba(190,205,225,.22)"
      : "rgba(255,255,255,.45)";
    ctx.fillRect(0, top - edgeH, w, 1.6 * u);
    // 3) Weathered joints every ~120px, so the wall has structure.
    ctx.fillStyle = p.isNight ? "rgba(10,14,20,.35)" : "rgba(40,48,56,.18)";
    const jointGap = 120 * u;
    const jointOffset = (state.world + jointGap * 100) % jointGap;
    for (let x = -jointOffset; x < w + jointGap; x += jointGap) {
      ctx.fillRect(x, top - edgeH, 1.6 * u, edgeH);
    }

    const g = ctx.createLinearGradient(0, top, 0, h);
    // Asphalt reads flattest near the far edge and darkens toward the camera.
    g.addColorStop(0, rgba(mixColor(p.deck, [255, 255, 255], 0.12)));
    g.addColorStop(0.22, rgba(p.deck));
    g.addColorStop(0.6, rgba(p.deckLow));
    g.addColorStop(0.86, rgba(mixColor(p.deckLow, [70, 80, 94], 0.16)));
    g.addColorStop(1, rgba(mixColor(p.deckLow, [120, 132, 150], 0.42)));
    ctx.fillStyle = g;
    ctx.fillRect(0, top, w, h - top);

    // Asphalt grain: deterministic speckles that scroll with the world.
    const grainSpan = w + 80;
    ctx.fillStyle = p.isNight
      ? "rgba(200,214,232,.13)"
      : "rgba(236,242,250,.13)";
    for (let i = 0; i < 90; i++) {
      const gx = ((i * 131 + state.world * 0.9) % grainSpan) - 40;
      const gy = top + 8 * u + ((i * 53) % Math.max(1, h - top - 10 * u));
      ctx.fillRect(gx, gy, 1.6 * u, 1.2 * u);
    }
    ctx.fillStyle = "rgba(0,0,0,.16)";
    for (let i = 0; i < 50; i++) {
      const gx = ((i * 197 + state.world * 0.7 + 37) % grainSpan) - 40;
      const gy = top + 14 * u + ((i * 71) % Math.max(1, h - top - 18 * u));
      ctx.fillRect(gx, gy, 2.2 * u, 1.4 * u);
    }

    // Depth cue: a shadow cast down the road from the kerb, so the deck clearly
    // sits BELOW the sea and the two planes never merge into one flat line.
    const lipShadow = ctx.createLinearGradient(0, top, 0, top + 18 * u);
    lipShadow.addColorStop(0, "rgba(0,0,0,.26)");
    lipShadow.addColorStop(0.5, "rgba(0,0,0,.09)");
    lipShadow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = lipShadow;
    ctx.fillRect(0, top, w, 18 * u);

    // A faint sky reflection on the top strip of wet asphalt.
    const wet = ctx.createLinearGradient(0, top, 0, top + 14 * u);
    wet.addColorStop(0, rgba(p.skyLow, p.isNight ? 0.06 : 0.14));
    wet.addColorStop(1, rgba(p.skyLow, 0));
    ctx.fillStyle = wet;
    ctx.fillRect(0, top, w, 14 * u);

    // Railing on the sea side: thin bright handrail + posts, standing ON the deck
    // edge band (above the kerb), so the runner's feet stay clear of it.
    // Bridge railing, drawn on the SEA side of the kerb. It occupies the band
    // immediately above the road surface, so it can never overlap the runner.
    const postGap = 74 * u;
    const postOffset = state.world % postGap;
    const railH = 9 * u;
    const railBottom = top - edgeH;
    const railTop = railBottom - railH;
    ctx.fillStyle = p.isNight ? "rgba(196,210,228,.26)" : "rgba(248,251,255,.34)";
    for (let x = -postOffset; x < w + postGap; x += postGap) {
      ctx.fillRect(x, railTop + 1.2 * u, 1.8 * u, railH - 1.2 * u);
    }
    ctx.fillStyle = p.isNight ? "rgba(214,226,244,.34)" : "rgba(252,254,255,.5)";
    ctx.fillRect(0, railTop, w, 1.4 * u);

    // Kerb highlight: a single warm edge where the runner's feet land.
    ctx.fillStyle = p.isNight ? "rgba(168,184,206,.55)" : "rgba(196,205,216,.6)";
    ctx.fillRect(0, top, w, 1.6 * u);

    // Edge line hugging the kerb: this is what makes the asphalt read as a road.
    ctx.fillStyle = p.isNight
      ? "rgba(226,234,246,.34)"
      : "rgba(244,240,222,.5)";
    ctx.fillRect(0, top + 7 * u, w, 2.4 * u);

    // Road wear: two long, soft tyre tracks plus irregular patches. Evenly spaced
    // lines read as graph paper, so everything here is offset and irregular.
    const trackY = top + (h - top) * 0.52;
    const track = ctx.createLinearGradient(0, trackY - 10 * u, 0, trackY + 10 * u);
    track.addColorStop(0, "rgba(0,0,0,0)");
    track.addColorStop(0.5, "rgba(0,0,0,.12)");
    track.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = track;
    ctx.fillRect(0, trackY - 10 * u, w, 20 * u);

    // Gravel speckle: dense enough to read as aggregate, too small to draw the eye.
    // (Drifting oval patches used to live here; they read as blobs moving down the
    // road, so they were removed. Grain + shadows carry the texture now.)
    for (let i = 0; i < 220; i++) {
      const sx = ((hash(i + 500) * (w + 160) + state.world * 1.15) % (w + 160)) - 80;
      const sy = top + 8 * u + hash(i + 900) * (h - top - 12 * u);
      const r = 0.7 + hash(i + 1300) * 1.1;
      ctx.fillStyle =
        hash(i + 1700) > 0.55
          ? "rgba(255,255,255,.10)"
          : "rgba(0,0,0,.12)";
      ctx.fillRect(sx, sy, r, r);
    }

    // Dashed lane markings: soft cream paint with a gentle glow. The modulo keeps
    // the scroll offset small so precision never drifts on very long runs.
    const dash = 46 * u,
      gap = 54 * u,
      period = dash + gap;
    const offset = (state.world + period * 1000) % period;
    // Lane paint runs just under the runner's feet, so it reads as the road
    // surface they are running on rather than a line far down the screen.
    const lineY = footY() + 22 * u;
    ctx.fillStyle = p.isNight ? "rgba(236,242,255,.55)" : "rgba(232,222,196,.62)";
    ctx.shadowColor = p.isNight
      ? "rgba(180,210,255,.35)"
      : "rgba(255,236,180,.25)";
    ctx.shadowBlur = 4 * u;
    for (let x = -period - offset; x < w + period; x += period) {
      ctx.fillRect(x, lineY, dash, 2.6 * u);
    }
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";

    // Baked-in paving: a very faint horizontal seam so the road never reads flat.
    ctx.fillStyle = "rgba(255,255,255,.025)";
    for (let i = 1; i <= 3; i++) {
      const y = top + ((h - top) * i) / 4;
      ctx.fillRect(0, y, w, 1);
    }
  }
  // Nothing is painted over the actors: drawDeck() owns the kerb line, and the
  // actors are drawn after the deck so they always sit on top of the road.

  // ---- Actors ----
  function drawAlien() {
    const player = state.player,
      u = unit(),
      ground = footY();
    const size = alienSize(),
      x = alienX(),
      baseY = Math.min(player.y, ground); // feet never draw above the road
    const air = clamp((ground - baseY) / (size * 0.95), 0, 1);
    const running = state.mode === "running";

    // Shadow stays on the deck and shrinks with height: a soft halo + dark core.
    const shadowAlpha = 0.5 * (1 - air * 0.72);
    const shadowW = size * 0.3 * (1 - air * 0.42);
    const shadowH = size * 0.055 * (1 - air * 0.42);
    // Soft falloff: a wide, faint pool plus a small dense core, so the contact
    // reads as ambient occlusion instead of a painted black hole.
    const pool = ctx.createRadialGradient(x, ground, 0, x, ground, shadowW * 1.6);
    pool.addColorStop(0, `rgba(6,10,16,${shadowAlpha * 0.55})`);
    pool.addColorStop(0.55, `rgba(6,10,16,${shadowAlpha * 0.22})`);
    pool.addColorStop(1, "rgba(6,10,16,0)");
    ctx.save();
    ctx.translate(x, ground);
    ctx.scale(1, shadowH / shadowW);
    ctx.fillStyle = pool;
    ctx.beginPath();
    ctx.arc(0, 0, shadowW * 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const swing = Math.sin(player.run * 16) * 0.5 * (running && player.onGround ? 1 : 0);

    // Legs.
    ctx.strokeStyle = "#5cbd45";
    ctx.lineWidth = size * 0.07;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const dir of [1, -1]) {
      const kick = player.onGround ? swing * dir : dir === 1 ? 0.5 : -0.3;
      ctx.beginPath();
      ctx.moveTo(x + dir * size * 0.08, baseY - size * 0.26);
      ctx.lineTo(x + dir * size * 0.095 + kick * size * 0.09, baseY - size * 0.13);
      ctx.lineTo(x + dir * size * 0.115 + kick * size * 0.19, baseY);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(x, baseY - size * 0.42);
    ctx.scale(1 / player.squash, player.squash);

    // Antenna.
    const sway = Math.sin(player.run * 9) * size * 0.02;
    ctx.strokeStyle = "#5cbd45";
    ctx.lineWidth = size * 0.038;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.22);
    ctx.quadraticCurveTo(sway, -size * 0.35, sway * 1.5, -size * 0.4);
    ctx.stroke();
    ctx.fillStyle = "#b4ef68";
    ctx.beginPath();
    ctx.arc(sway * 1.5, -size * 0.41, size * 0.048, 0, Math.PI * 2);
    ctx.fill();

    // Body and belly.
    ctx.fillStyle = "#7fd158";
    ctx.beginPath();
    ctx.ellipse(0, -size * 0.03, size * 0.23, size * 0.29, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#a4e877";
    ctx.beginPath();
    ctx.ellipse(0, size * 0.02, size * 0.15, size * 0.19, 0, 0, Math.PI * 2);
    ctx.fill();

    // Arms.
    ctx.strokeStyle = "#5cbd45";
    ctx.lineWidth = size * 0.042;
    for (const dir of [1, -1]) {
      ctx.beginPath();
      ctx.moveTo(dir * size * 0.18, -size * 0.1);
      ctx.lineTo(dir * size * 0.26, -size * (0.02 + (player.onGround ? 0 : 0.1)));
      ctx.stroke();
    }

    // Eyes with pupils and a highlight; blink on a slow cycle.
    const blink = Math.sin(state.elapsed * 1.3) > 0.985 ? 0.12 : 1;
    const eyeR = size * 0.048;
    for (const dx of [-size * 0.082, size * 0.082]) {
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.ellipse(dx, -size * 0.12, eyeR * 1.2, eyeR * 1.35 * blink, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1b2a2e";
      ctx.beginPath();
      ctx.ellipse(dx + size * 0.012, -size * 0.118, eyeR * 0.6, eyeR * 0.75 * blink, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Mouth: smile on the ground, small "o" in the air.
    ctx.strokeStyle = "#3a7442";
    ctx.lineWidth = size * 0.016;
    ctx.lineCap = "round";
    if (player.onGround) {
      ctx.beginPath();
      ctx.arc(0, -size * 0.02, size * 0.042, 0.3, Math.PI - 0.3);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(0, -size * 0.02, size * 0.022, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawObstacle(item) {
    const u = unit(),
      ground = footY(),
      s = item.scale * u;
    ctx.save();
    ctx.translate(item.x, ground);
    ctx.scale(s, s);
    ctx.fillStyle = "rgba(6,10,16,.22)";
    ctx.beginPath();
    ctx.ellipse(0, 0, 34, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(6,10,16,.32)";
    ctx.beginPath();
    ctx.ellipse(0, -1.5, 25, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();
    if (item.type === "crate") {
      ctx.fillStyle = "#cb9257";
      ctx.strokeStyle = "#8a5a2f";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-24, -46, 48, 46, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "rgba(255,228,186,.25)";
      ctx.fillRect(-20, -42, 40, 7);
      ctx.strokeStyle = "#a8723d";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-19, -39);
      ctx.lineTo(19, -5);
      ctx.moveTo(19, -39);
      ctx.lineTo(-19, -5);
      ctx.stroke();
    } else if (item.type === "cone") {
      ctx.fillStyle = "#f2814a";
      ctx.strokeStyle = "#a8542f";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-15, -8);
      ctx.lineTo(-4, -50);
      ctx.quadraticCurveTo(0, -55, 4, -50);
      ctx.lineTo(15, -8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#fbf3dc";
      ctx.beginPath();
      ctx.moveTo(-8, -32);
      ctx.lineTo(8, -32);
      ctx.lineTo(11, -21);
      ctx.lineTo(-11, -21);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#e2683a";
      ctx.strokeStyle = "#a8542f";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-21, -9, 42, 9, 3);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = "#9ba1ab";
      ctx.strokeStyle = "#6b7280";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-25, 0);
      ctx.quadraticCurveTo(-27, -20, -12, -31);
      ctx.quadraticCurveTo(3, -42, 17, -29);
      ctx.quadraticCurveTo(26, -21, 25, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,.3)";
      ctx.beginPath();
      ctx.ellipse(-8, -24, 9, 5.5, -0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawOrb(item) {
    const u = unit();
    const bob = Math.sin(state.elapsed * 3 + item.phase) * 3.5 * u;
    const pulse = 1 + Math.sin(state.elapsed * 5 + item.phase) * 0.07;
    ctx.save();
    ctx.translate(item.x, item.y + bob);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = "rgba(140,235,90,.2)";
    ctx.beginPath();
    ctx.arc(0, 0, 14 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#84e043";
    ctx.strokeStyle = "#c3f79a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 8 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.9)";
    ctx.beginPath();
    ctx.arc(-2.4 * u, -2.8 * u, 2.4 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ---- Particles ----
  function spawnParticle(x, y, vx, vy, life, size, color) {
    const particle = state.particles.find((p) => !p.active);
    if (!particle) return;
    Object.assign(particle, {
      active: true,
      x,
      y,
      vx,
      vy,
      life,
      maxLife: life,
      size,
      color,
    });
  }
  function burst(x, y, count, colors, force) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2,
        speed = rand(force * 0.35, force);
      spawnParticle(
        x,
        y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        rand(0.24, 0.55),
        rand(2, 4),
        colors[i % colors.length],
      );
    }
  }
  function updateParticles(dt) {
    for (const p of state.particles) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 720 * dt;
      const k = p.life / p.maxLife;
      ctx.globalAlpha = k;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }

  // ---- Spawning: one group at a time, always clearable with a single jump ----
  function gapDistance(seconds) {
    // Measured in seconds at the current speed, so faster play keeps the same reaction time.
    return Math.max(CONFIG.minGap, seconds) * state.speed;
  }

  function spawnGroup() {
    const u = unit();
    const startX = state.width + 40;
    // Never spawn a wall: at most two obstacles, and only side by side.
    const roll = Math.random();
    if (roll < 0.58) {
      const type = pick(["crate", "cone", "rock"]);
      const scale = rand(0.94, 1.06);
      state.obstacles.push({ x: startX, type, scale });
      spawnOrbsOver(startX, type, scale);
      state.nextSpawnIn = gapDistance(
        CONFIG.gapBase + rand(0, CONFIG.gapJitter),
      );
      return;
    }
    if (roll < 0.8) {
      const type = pick(["crate", "cone"]);
      state.obstacles.push({ x: startX, type, scale: 1 });
      state.obstacles.push({ x: startX + 30 * u, type, scale: 1 });
      spawnOrbsOver(startX + 15 * u, type, 1);
      state.nextSpawnIn = gapDistance(
        CONFIG.gapBase + 0.35 + rand(0, CONFIG.gapJitter),
      );
      return;
    }
    // Orb-only stretch: pure reward, no hazard.
    const count = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      const k = count > 1 ? i / (count - 1) : 0.5;
      state.pickups.push({
        x: startX + i * 42 * u,
        y: footY() - (52 + Math.sin(k * Math.PI) * 26) * u,
        phase: rand(0, 6),
        taken: false,
      });
    }
    state.nextSpawnIn = gapDistance(CONFIG.gapBase);
  }

  // Orbs sit on the path the alien actually flies when clearing this obstacle:
  // a low arc hugging the prop, high enough to be worth catching, never floating.
  function spawnOrbsOver(x, type, scale) {
    const u = unit(),
      metrics = OBSTACLE[type],
      ground = footY();
    const count = 4;
    const propTop = metrics.height * scale * u;
    // Hug the prop: the lowest orbs sit just above its crown, the middle of the
    // arc clears it by a comfortable jump. Peak stays well under the ~150px max jump.
    const rise = 40 * u;
    for (let i = 0; i < count; i++) {
      const k = (i + 0.5) / count;
      const arc = Math.sin(k * Math.PI);
      state.pickups.push({
        x: x + (k - 0.5) * 120 * u,
        y: ground - (propTop + rise * arc + 18 * u * arc),
        phase: rand(0, 6),
        taken: false,
      });
    }
  }

  // ---- Update ----
  function updateWorld(dt) {
    state.runTime += dt;
    state.clock += dt;
    // Speed is driven by the score, so a better run is always a faster run.
    // Exponential easing: quick early gains, then a long, smooth crawl to maxSpeed.
    state.speed =
      CONFIG.startSpeed +
      (CONFIG.maxSpeed - CONFIG.startSpeed) *
        (1 - Math.exp(-state.score / CONFIG.speedScoreScale));
    state.world += state.speed * dt;
    state.score +=
      CONFIG.distanceRate * dt * (state.speed / CONFIG.startSpeed);

    state.nextSpawnIn -= state.speed * dt;
    if (state.nextSpawnIn <= 0) spawnGroup();

    for (const o of state.obstacles) o.x -= state.speed * dt;
    for (const p of state.pickups) p.x -= state.speed * dt;
    state.obstacles = state.obstacles.filter((o) => o.x > -140);
    state.pickups = state.pickups.filter((p) => p.x > -60 && !p.taken);
    for (const cloud of state.clouds) cloud.x -= cloud.speed * dt;
  }

  function updatePlayer(dt) {
    const player = state.player,
      ground = footY(),
      size = alienSize();
    player.run += dt * (state.speed / 42) * (player.onGround ? 1 : 0.25);
    player.squash += (1 - player.squash) * Math.min(1, dt * 15);

    if (!player.onGround) {
      // Holding the key adds a small lift, but never past a fixed ceiling, so the
      // jump has a predictable height no matter how long the key is held.
      if (player.hold > 0 && player.vy < 0) {
        const lift = player.y - (player.peakY || ground);
        if (lift > -CONFIG.holdMaxRise) {
          player.vy -= CONFIG.jumpBoost * dt;
        }
        player.hold -= dt;
      }
      player.vy += CONFIG.gravity * dt;
      player.y += player.vy * dt;
      if (player.y >= ground) {
        player.y = ground;
        player.vy = 0;
        player.onGround = true;
        player.jumping = false;
        player.squash = 0.84;
        for (let i = 0; i < 4; i++)
          spawnParticle(
            alienX() + rand(-14, 6),
            ground,
            rand(-70, -20),
            rand(-50, -10),
            0.3,
            3,
            "rgba(236,240,226,.9)",
          );
        sound("land");
      }
    } else {
      player.y = ground;
      // A dust puff on every footfall, plus a light trickle while sprinting.
      const step = Math.floor((player.run * 16) / Math.PI);
      if (step !== player.step) {
        player.step = step;
        spawnParticle(
          alienX() - 9 * unit(),
          ground - 2 * unit(),
          rand(-52, -26),
          rand(-30, -14),
          0.28,
          2.2 * unit(),
          "rgba(196,192,180,.34)",
        );
      }
      if (Math.random() < dt * 10)
        spawnParticle(
          alienX() - 8 * unit(),
          ground - 2 * unit(),
          rand(-36, -14),
          rand(-20, -8),
          0.22,
          1.8 * unit(),
          "rgba(208,206,196,.26)",
        );
    }

    // Jump buffering: pressing slightly before landing still jumps.
    player.buffer = Math.max(0, player.buffer - dt);
    if (player.buffer > 0 && player.onGround) {
      player.buffer = 0;
      jump();
    }

    // Collisions use a smaller box than the art, so near-misses feel fair.
    const halfAlien = size * 0.17 * CONFIG.hitboxShrink;
    for (const o of state.obstacles) {
      const metrics = OBSTACLE[o.type];
      const scale = o.scale * unit();
      const halfW = metrics.halfW * scale * CONFIG.hitboxShrink;
      const top = ground - metrics.height * scale + 6;
      if (
        Math.abs(o.x - alienX()) < halfAlien + halfW &&
        player.y > top
      ) {
        endRun();
        return;
      }
    }
    for (const p of state.pickups) {
      if (p.taken) continue;
      const bob = Math.sin(state.elapsed * 3 + p.phase) * 3.5 * unit();
      if (
        Math.hypot(p.x - alienX(), p.y + bob - (player.y - size * 0.42)) <
        size * 0.3 + 12 * unit()
      )
        collectOrb(p);
    }
  }

  function jump() {
    if (state.mode === "title" || state.mode === "over") {
      startGame();
      return;
    }
    if (state.mode === "paused") {
      resumeGame();
      return;
    }
    if (state.mode !== "running") return;
    const player = state.player;
    if (!player.onGround) {
      player.buffer = 0.14;
      return;
    } // single jump only
    player.onGround = false;
    player.jumping = true;
    player.buffer = 0;
    player.vy = -CONFIG.jumpVelocity * Math.sqrt(unit());
    player.peakY = player.y;
    player.hold = CONFIG.holdTime;
    player.squash = 1.16;
    burst(alienX(), player.y, 5, ["#b9f583", "#e6ffc4", "#8ede63"], 90);
    sound("jump");
  }
  function releaseJump() {
    const player = state.player;
    player.hold = 0;
    if (player.jumping && !player.onGround && player.vy < 0) {
      player.vy *= CONFIG.jumpCut;
      player.jumping = false;
    }
  }

  function startGame() {
    initAudio();
    state.mode = "running";
    state.runTime = 0;
    state.score = 0;
    state.orbs = 0;
    state.world = 0;
    state.speed = CONFIG.startSpeed;
    state.obstacles = [];
    state.pickups = [];
    // Grace period: the first obstacle appears only after ~1.6s of running.
    state.nextSpawnIn = state.width * 0.55 + 300;
    Object.assign(state.player, {
      y: footY(),
      vy: 0,
      onGround: true,
      jumping: false,
      squash: 1,
      buffer: 0,
    });
    for (const p of state.particles) p.active = false;
    hideScreens();
    updateHud();
  }
  function endRun() {
    if (state.mode !== "running") return;
    state.mode = "over";
    state.shake = 0.28;
    burst(
      alienX(),
      state.player.y - 28 * unit(),
      20,
      ["#b9f583", "#efffcb", "#ffbd79", "#ffffff"],
      240,
    );
    sound("hit");
    // Clear the lane so the result panel sits over a calm, readable scene.
    state.pickups = [];
    state.obstacles = state.obstacles.filter((o) => o.x > alienX() + 120);
    const final = Math.floor(state.score);
    const isRecord = final > state.best;
    state.best = Math.max(state.best, final);
    saveBest(state.best);
    ui.finalScore.textContent = String(final);
    ui.finalOrbs.textContent = String(state.orbs);
    ui.bestScore.textContent = String(state.best).padStart(5, "0");
    ui.bestScore.classList.toggle("record", isRecord);
    updateHud();
    ui.over.classList.remove("hidden");
  }
  function collectOrb(orb) {
    if (orb.taken) return;
    orb.taken = true;
    state.orbs += 1;
    state.score += CONFIG.orbPoints;
    burst(orb.x, orb.y, 8, ["#b9f583", "#eaffb8", "#7ce05a"], 130);
    sound("orb");
    updateHud();
  }
  function pauseGame() {
    if (state.mode !== "running") return;
    state.mode = "paused";
    ui.pause.classList.remove("hidden");
    setPauseButton(true);
  }
  function resumeGame() {
    if (state.mode !== "paused") return;
    state.mode = "running";
    ui.pause.classList.add("hidden");
    setPauseButton(false);
    state.lastTime = performance.now();
  }
  function hideScreens() {
    ui.title.classList.add("hidden");
    ui.pause.classList.add("hidden");
    ui.over.classList.add("hidden");
    setPauseButton(false);
  }
  // The pause button carries a play icon through CSS, so only state is toggled.
  function setPauseButton(paused) {
    ui.pauseButton.classList.toggle("is-playing", paused);
    ui.pauseButton.setAttribute("aria-label", paused ? "Lanjutkan" : "Jeda");
  }
  // Sound toggle: flips mute, persists it, and keeps the button state honest.
  function toggleSound() {
    state.muted = !state.muted;
    saveMuted(state.muted);
    initAudio();
    if (state.audio) state.audio.master.gain.value = state.muted ? 0 : 0.12;
    renderSound();
    if (!state.muted) sound("orb");
  }
  function renderSound() {
    const on = !state.muted;
    // Icon swap is CSS-driven; the label and pressed state carry the meaning.
    ui.soundButton.setAttribute("aria-pressed", String(on));
    ui.soundButton.title = on ? "Matikan suara (M)" : "Nyalakan suara (M)";
    ui.soundButton.setAttribute(
      "aria-label",
      on ? "Matikan suara" : "Nyalakan suara",
    );
  }
  function updateHud() {
    ui.score.textContent = String(Math.floor(state.score)).padStart(
      5,
      "0",
    );
    ui.orbs.textContent = String(state.orbs);
    ui.best.textContent = String(state.best).padStart(5, "0");
  }

  // ---- Sound: tiny synthesized blips, created on first input ----
  function initAudio() {
    if (state.audio) {
      if (state.audio.context.state === "suspended")
        state.audio.context.resume();
      return;
    }
    try {
      const AudioContext =
        window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      state.audio = { context: new AudioContext(), master: null };
      state.audio.master = state.audio.context.createGain();
      state.audio.master.gain.value = state.muted ? 0 : 0.12;
      state.audio.master.connect(state.audio.context.destination);
      // Mobile Safari can start a context created inside a gesture as suspended.
      if (!state.muted && state.audio.context.state === "suspended")
        state.audio.context.resume();
    } catch {
      state.audio = null;
    }
  }
  function sound(type) {
    if (state.muted) return;
    initAudio();
    if (!state.audio) return;
    const ac = state.audio.context,
      now = ac.currentTime;
    const presets = {
      jump: [430, 660, 0.11, "sine", 0.18],
      orb: [780, 1200, 0.15, "triangle", 0.16],
      hit: [170, 66, 0.22, "sawtooth", 0.26],
      land: [250, 170, 0.06, "sine", 0.09],
    };
    const preset = presets[type];
    if (!preset) return;
    const [from, to, duration, wave, volume] = preset;
    const osc = ac.createOscillator(),
      gain = ac.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, now);
    osc.frequency.exponentialRampToValueAtTime(to, now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(state.audio.master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  // ---- Render loop ----
  function render(dt) {
    const p = palette();
    ctx.save();
    if (state.shake > 0) {
      const m = state.shake * 10;
      ctx.translate(rand(-m, m), rand(-m, m));
    }
    drawSky(p);
    drawHills(p);
    drawSea(p);
    drawDeck(p);
    // Props first, then the player: obstacles pass right through the alien's lane,
    // so the alien must always be the topmost actor or a crate would hide the runner.
    for (const obstacle of state.obstacles) drawObstacle(obstacle);
    drawAlien();
    for (const orb of state.pickups) drawOrb(orb);
    updateParticles(dt);
    ctx.restore();
    // Vignette outside the shake transform so it always frames the whole screen.
    ctx.fillStyle = vignette();
    ctx.fillRect(0, 0, state.width, state.height);
  }

  function frame(now) {
    const dt = Math.min(
      0.033,
      Math.max(0, (now - (state.lastTime || now)) / 1000),
    );
    state.lastTime = now;
    if (state.mode === "running") {
      state.elapsed += dt;
      updateWorld(dt);
      updatePlayer(dt);
      updateHud();
    } else if (state.mode === "title") {
      state.elapsed += dt;
      state.clock += dt;
      state.world += 70 * dt;
      state.player.run += dt * 6;
      for (const cloud of state.clouds) cloud.x -= cloud.speed * dt;
    }
    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt);
    if (state.debug) {
      const p = palette();
      document.documentElement.dataset.hb = JSON.stringify({
        mode: state.mode,
        score: Math.floor(state.score),
        orbs: state.orbs,
        y: state.player.y,
        vy: state.player.vy,
        onGround: state.player.onGround,
        ground: footY(),
        speed: state.speed,
        deck: p.deck,
        deckLow: p.deckLow,
        obstacles: state.obstacles.map((o) => ({
          x: Math.round(o.x),
          type: o.type,
        })),
        pickups: state.pickups
          .filter((p) => !p.taken)
          .map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
      });
    }
    render(state.mode === "paused" ? 0 : dt);
    requestAnimationFrame(frame);
  }

  // ---- Input ----
  const activate = () => {
    if (state.mode === "paused") resumeGame();
    else if (state.mode !== "running") startGame();
    else jump();
  };
  ui.title.addEventListener("click", startGame);
  ui.over.addEventListener("click", startGame);
  ui.pause.addEventListener("click", resumeGame);
  ui.pauseButton.addEventListener("click", (event) => {
    event.stopPropagation();
    if (state.mode === "paused") resumeGame();
    else pauseGame();
  });
  ui.soundButton.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleSound();
  });
  canvas.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    activate();
  });
  window.addEventListener("resize", resize);
  window.addEventListener("keydown", (event) => {
    if (event.code === "Space" || event.code === "ArrowUp") {
      event.preventDefault();
      if (!event.repeat) activate();
    } else if (event.code === "KeyP" || event.code === "Escape") {
      if (state.mode === "running") pauseGame();
      else if (state.mode === "paused") resumeGame();
    } else if (event.code === "KeyM" && !event.repeat) {
      toggleSound();
    }
  });
  window.addEventListener("keyup", (event) => {
    if (event.code === "Space" || event.code === "ArrowUp") releaseJump();
  });
  window.addEventListener("blur", () => {
    if (state.mode === "running") pauseGame();
  });

  resize();
  state.player.y = footY();
  renderSound();
  requestAnimationFrame((now) => {
    state.lastTime = now;
    requestAnimationFrame(frame);
  });
})();
