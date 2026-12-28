import type * as THREE from "three";

export interface ShowcaseEngineOptions {
  root: HTMLElement;
  isPhone: boolean;
  introActive: boolean;
}

/**
 * Dual-layer ambient + scroll-morphing 3D particle engine for CLINIQ DATA Showcase.
 *
 * Layer 0 (`#cq-gl`): Three.js WebGL single-draw-call `Points` cloud morphing
 *   across 7 clinical shapes (Galaxy -> Medallion Layers -> RxNorm Chip ->
 *   Privacy Shield -> DNA Helix -> Orbit Ring -> Warp Tunnel) + starfield warp.
 * Layer 1 (`#cq-suck`): Lightweight 2D Canvas dots with cursor gravity & click ripples.
 * Pure CSS 3D Orbit (`#cq-orbit` / `#cq-ring3`): Pointer-drag carousel with inertia.
 *
 * Automatically degrades on phones, save-data, <=2 GB RAM, or prefers-reduced-motion.
 */
export function mountShowcaseEngine({
  root,
  isPhone,
  introActive,
}: ShowcaseEngineOptions): () => void {
  const byId = <T extends HTMLElement = HTMLElement>(id: string): T | null =>
    root.querySelector<T>(`#${id}`);

  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
    deviceMemory?: number;
  };

  const reduceMotion =
    nav.connection?.saveData ||
    ["slow-2g", "2g", "3g"].includes(nav.connection?.effectiveType ?? "") ||
    (nav.deviceMemory ?? 8) <= 2 ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const lowSpec = isPhone || (navigator.hardwareConcurrency || 8) <= 4;

  const controller = new AbortController();
  const { signal } = controller;
  const cleanups: Array<() => void> = [];

  // ── 1. Section reveal + dot navigation highlight ───────────────────────────
  const sections = Array.from(root.querySelectorAll<HTMLElement>("section.cq-sec"));
  const dotsWrap = byId("cq-dots");
  const dots = dotsWrap ? Array.from(dotsWrap.querySelectorAll<HTMLButtonElement>("button")) : [];

  const revealObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("on");
          if (entry.intersectionRatio >= 0.35) {
            dots.forEach((dot, idx) => {
              dot.classList.toggle("on", sections[idx] === entry.target);
            });
          }
        }
      }
    },
    { threshold: [0, 0.1, 0.35, 0.65] }
  );
  sections.forEach((sec) => revealObserver.observe(sec));
  // Ensure hero is visible immediately
  sections[0]?.classList.add("on");
  dots[0]?.classList.add("on");
  cleanups.push(() => revealObserver.disconnect());

  // ── 2. Scrolled navbar glass transition ────────────────────────────────────
  const navEl = byId("cq-nav");
  const onScrollNav = () => {
    navEl?.classList.toggle("scrolled", window.scrollY > 20);
  };
  onScrollNav();
  window.addEventListener("scroll", onScrollNav, { passive: true, signal });

  // ── 3. Pointer tracking + click shockwave ──────────────────────────────────
  const pointer = { x: 0, y: 0, on: false };
  let pulse: { x: number; y: number; t: number } | null = null;
  let warpImpulse = 0;

  window.addEventListener(
    "pointerdown",
    (e) => {
      if (
        e.button === 0 &&
        e.target instanceof Element &&
        !e.target.closest("a,button,input,select,label,form,#cq-orbit,nav,.cq-interactive")
      ) {
        pulse = { x: e.clientX, y: e.clientY, t: performance.now() };
      }
    },
    { signal }
  );
  window.addEventListener(
    "pointermove",
    (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.on = true;
    },
    { passive: true, signal }
  );
  document.documentElement.addEventListener(
    "pointerleave",
    () => {
      pointer.on = false;
    },
    { signal }
  );

  // ── 4. Pure CSS 3D Orbit Carousel (pauses when offscreen) ──────────────────
  if (!isPhone) {
    const orbit = byId("cq-orbit");
    const ring = byId("cq-ring3");
    if (orbit && ring) {
      const core = ring.querySelector<HTMLElement>(".cq-core");
      const cards = Array.from(ring.querySelectorAll<HTMLElement>(".cq-card3"));
      const stepDeg = cards.length > 0 ? 360 / cards.length : 36;
      let angle = 0;
      let vel = reduceMotion ? 0 : 0.17;
      let dragging = false;
      let lastX = 0;
      let rafId = 0;
      let lastTs = 0;

      const updateRadius = () => {
        const w = orbit.clientWidth;
        ring.style.setProperty("--cw", `${Math.max(92, Math.min(134, w * 0.13))}px`);
        ring.dataset.r = String(Math.min(w * 0.36, 330));
      };
      updateRadius();
      window.addEventListener("resize", updateRadius, { signal });

      orbit.addEventListener(
        "pointerdown",
        (e) => {
          dragging = true;
          lastX = e.clientX;
          orbit.setPointerCapture(e.pointerId);
        },
        { signal }
      );
      orbit.addEventListener(
        "pointermove",
        (e) => {
          if (dragging) {
            vel = (e.clientX - lastX) * 0.25;
            lastX = e.clientX;
          }
        },
        { signal }
      );
      orbit.addEventListener(
        "lostpointercapture",
        () => {
          dragging = false;
        },
        { signal }
      );

      const tickOrbit = (ts: number) => {
        const dt = lastTs ? Math.min(2, (ts - lastTs) / 16.67) : 1;
        lastTs = ts;
        if (!dragging) {
          vel += ((reduceMotion ? 0 : 0.17) - vel) * 0.025;
        }
        angle += vel * dt;
        const radius = Number(ring.dataset.r) || 280;
        ring.style.transform = `rotateX(-13deg) rotateY(${angle}deg)`;
        if (core) {
          core.style.transform = `rotateY(${-angle}deg) rotateX(13deg)`;
        }
        cards.forEach((card, i) => {
          const cardAngle = i * stepDeg;
          const norm = (((cardAngle + angle) % 360) + 360) % 360;
          const facing = (Math.cos((norm * Math.PI) / 180) + 1) / 2;
          card.style.transform = `rotateY(${cardAngle}deg) translateZ(${radius}px)`;
          card.style.opacity = String(0.32 + facing * 0.68);
        });
        rafId = requestAnimationFrame(tickOrbit);
      };

      const orbitVis = new IntersectionObserver(([entry]) => {
        cancelAnimationFrame(rafId);
        lastTs = 0;
        if (entry.isIntersecting && !signal.aborted) {
          rafId = requestAnimationFrame(tickOrbit);
        }
      });
      orbitVis.observe(orbit);

      cleanups.push(() => {
        orbitVis.disconnect();
        cancelAnimationFrame(rafId);
        ring.style.transform = "";
        if (core) core.style.transform = "";
        cards.forEach((c) => {
          c.style.transform = "";
          c.style.opacity = "";
        });
      });
    }
  }

  // ── 5. Layer 1: 2D Canvas Ambient Dust + Cursor Gravity ────────────────────
  const suckCanvas = byId<HTMLCanvasElement>("cq-suck");
  let suckRaf = 0;
  if (!reduceMotion && suckCanvas) {
    const ctx = suckCanvas.getContext("2d");
    if (ctx) {
      let width = 0;
      let height = 0;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const resize2d = () => {
        width = window.innerWidth;
        height = window.innerHeight;
        suckCanvas.width = Math.floor(width * dpr);
        suckCanvas.height = Math.floor(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };
      resize2d();
      window.addEventListener("resize", resize2d, { signal });

      const count = isPhone ? 16 : lowSpec ? 68 : 240;
      const palette = ["37,99,235", "14,165,233", "22,163,74"];

      interface Dot {
        x: number;
        y: number;
        r: number;
        c: string;
        a: number;
        phase: number;
        dead: boolean;
        vx: number;
        vy: number;
      }

      const resetDot = (d?: Dot): Dot => {
        const dot = d ?? { x: 0, y: 0, r: 1, c: palette[0], a: 0, phase: 0, dead: false, vx: 0, vy: 0 };
        dot.x = Math.random() * width;
        dot.y = Math.random() * height;
        dot.r = isPhone ? Math.random() * 2 + 1.8 : Math.random() * 1.4 + 0.55;
        dot.c = palette[Math.random() < 0.62 ? 0 : Math.random() < 0.58 ? 1 : 2];
        dot.a = 0;
        dot.phase = Math.random() * Math.PI * 2;
        dot.dead = false;
        dot.vx = (Math.random() - 0.5) * 0.22;
        dot.vy = -Math.random() * 0.18 - 0.05;
        return dot;
      };

      const dotsArr = Array.from({ length: count }, () => {
        const d = resetDot();
        d.a = Math.random();
        return d;
      });

      const draw2d = () => {
        ctx.clearRect(0, 0, width, height);
        const now = performance.now();
        const tSec = now / 1000;
        const pulseAge = pulse ? (now - pulse.t) / 1000 : 99;

        for (const d of dotsArr) {
          if (isPhone) {
            d.x += d.vx;
            d.y += d.vy;
            if (d.y < -10 || d.x < -10 || d.x > width + 10) {
              resetDot(d);
              d.y = height + 6;
            }
          }

          if (pulse && pulseAge < 1.1) {
            const dx = d.x - pulse.x;
            const dy = d.y - pulse.y;
            const dist = Math.hypot(dx, dy) + 0.01;
            const ringR = pulseAge * 380;
            const push = Math.exp(-((dist - ringR) ** 2) / 1800) * (1 - pulseAge / 1.1) * 2.2;
            d.x += (dx / dist) * push;
            d.y += (dy / dist) * push;
          }

          if (pointer.on && !isPhone) {
            const dx = pointer.x - d.x;
            const dy = pointer.y - d.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 170 && !d.dead) {
              const pull = dist < 110 ? 0.085 : 0.024;
              d.x += dx * pull;
              d.y += dy * pull;
              if (dist < 7) d.dead = true;
            }
          }

          if (d.dead) {
            d.a -= 0.14;
            d.r *= 0.85;
            if (d.a <= 0) resetDot(d);
          } else {
            d.a = Math.min(1, d.a + 0.006);
          }

          const twinkle = 0.58 + 0.42 * Math.sin(tSec * 1.4 + d.phase);
          ctx.fillStyle = `rgba(${d.c},${Math.max(0, d.a) * twinkle * 0.65})`;
          ctx.beginPath();
          ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
          ctx.fill();
        }
        suckRaf = requestAnimationFrame(draw2d);
      };
      suckRaf = requestAnimationFrame(draw2d);
      cleanups.push(() => cancelAnimationFrame(suckRaf));
    }
  }

  // ── 6. Layer 0: Three.js WebGL GPU Particle Morph (lazy-loaded) ────────────
  let glRaf = 0;
  if (!isPhone && !reduceMotion) {
    import("three")
      .then(async (T) => {
        if (document.fonts?.ready) {
          await document.fonts.ready;
        }
        if (signal.aborted) return;
        mountWebGL(T);
      })
      .catch(() => {
        // Gracefully skip WebGL if unavailable (e.g. headless software context)
      });
  }

  function mountWebGL(T: typeof THREE) {
    const canvas = byId<HTMLCanvasElement>("cq-gl");
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new T.WebGLRenderer({
        canvas,
        antialias: false,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    const introEndAt = introActive ? performance.now() + 1450 : -1e9;
    const pr = lowSpec ? Math.min(window.devicePixelRatio || 1, 1) : Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(pr);

    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(60, 1, 0.1, 600);
    camera.position.set(0, 0, 38);

    const narrow = window.innerWidth < 760;
    const particleCount = lowSpec ? (narrow ? 4500 : 7500) : 15000;
    const TWO_PI = Math.PI * 2;
    const rand = Math.random;
    const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(TWO_PI * rand());

    // Shape 0: 4-arm Spiral Galaxy (Hero)
    const makeGalaxy = () => {
      const arr = new Float32Array(particleCount * 3);
      for (let i = 0; i < particleCount; i++) {
        const arm = i % 4;
        const radius = rand() ** 1.55 * 24 + 0.5;
        const theta = radius * 0.32 + (arm * TWO_PI) / 4 + gauss() * 0.28;
        arr[i * 3] = Math.cos(theta) * radius + gauss() * 0.55;
        arr[i * 3 + 1] = gauss() * (1.6 - radius / 22) * 0.6;
        arr[i * 3 + 2] = Math.sin(theta) * radius + gauss() * 0.55;
      }
      return arr;
    };

    // Helper: rasterize an offscreen 2D canvas drawing into a 3D particle cloud
    const sampleCanvasShape = (
      drawFn: (ctx: CanvasRenderingContext2D) => void,
      scale: number,
      depthSpread = 0.9
    ) => {
      const size = 900;
      const off = document.createElement("canvas");
      off.width = off.height = size;
      const c = off.getContext("2d");
      if (!c) return new Float32Array(particleCount * 3);
      c.fillStyle = c.strokeStyle = "#fff";
      c.lineCap = c.lineJoin = "round";
      drawFn(c);
      const data = c.getImageData(0, 0, size, size).data;
      const pts: number[] = [];
      for (let y = 0; y < size; y += 2) {
        for (let x = 0; x < size; x += 2) {
          if (data[(y * size + x) * 4 + 3] > 128) pts.push(x, y);
        }
      }
      const out = new Float32Array(particleCount * 3);
      const total = pts.length / 2;
      if (total === 0) return out;
      for (let i = 0; i < particleCount; i++) {
        const pick = ((rand() * total) | 0) * 2;
        out[i * 3] = (pts[pick] / size - 0.5) * scale + gauss() * 0.05;
        out[i * 3 + 1] = -(pts[pick + 1] / size - 0.5) * scale + gauss() * 0.05;
        out[i * 3 + 2] = gauss() * depthSpread;
      }
      return out;
    };

    // Shape 1: Stacked Medallion Planes (Bronze / Silver / Gold)
    const makeMedallionLayers = () => {
      const arr = new Float32Array(particleCount * 3);
      const ys = [-7.2, 0, 7.2];
      for (let i = 0; i < particleCount; i++) {
        const layer = i % 3;
        const size = 15.5 - layer * 1.6;
        const u = (rand() - 0.5) * size;
        const v = (rand() - 0.5) * size;
        // Denser edges so each slab looks crisp and architectural
        const snapEdge = rand() < 0.22;
        const x = snapEdge ? (rand() < 0.5 ? -size / 2 : size / 2) : u;
        const z = snapEdge ? (rand() - 0.5) * size : v;
        arr[i * 3] = x + gauss() * 0.14;
        arr[i * 3 + 1] = ys[layer] + gauss() * 0.22;
        arr[i * 3 + 2] = z + gauss() * 0.14;
      }
      return arr;
    };

    // Shape 2: RxNorm AI Microchip with "RX" cutout
    const drawRxChip = (ctx: CanvasRenderingContext2D) => {
      ctx.lineWidth = 26;
      ctx.strokeRect(250, 250, 400, 400);
      ctx.fillRect(340, 340, 220, 220);
      ctx.globalCompositeOperation = "destination-out";
      ctx.font = "700 94px Inter, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("RX", 450, 456);
      ctx.globalCompositeOperation = "source-over";
      ctx.lineWidth = 16;
      for (let i = 0; i < 6; i++) {
        const p = 300 + i * 60;
        const segs = [
          [p, 250, p, 168],
          [p, 650, p, 732],
          [250, p, 168, p],
          [650, p, 732, p],
        ];
        for (const [x1, y1, x2, y2] of segs) {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
      }
      ctx.lineWidth = 12;
      const traces = [
        [300, 168, -80, -60],
        [540, 168, 60, -70],
        [168, 420, -70, 0],
        [732, 360, 80, -50],
        [420, 732, -40, 80],
        [600, 732, 90, 60],
      ];
      for (const [x, y, dx, dy] of traces) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + dx * 0.5, y + dy);
        ctx.lineTo(x + dx, y + dy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x + dx, y + dy, 16, 0, TWO_PI);
        ctx.fill();
      }
    };

    // Shape 3: Privacy Shield with Checkmark cutout
    const drawShield = (ctx: CanvasRenderingContext2D) => {
      ctx.beginPath();
      ctx.moveTo(450, 95);
      ctx.lineTo(725, 200);
      ctx.quadraticCurveTo(720, 565, 450, 795);
      ctx.quadraticCurveTo(180, 565, 175, 200);
      ctx.closePath();
      ctx.fill();

      ctx.globalCompositeOperation = "destination-out";
      ctx.lineWidth = 54;
      ctx.beginPath();
      ctx.moveTo(325, 435);
      ctx.lineTo(418, 530);
      ctx.lineTo(590, 335);
      ctx.stroke();
      ctx.globalCompositeOperation = "source-over";
    };

    // Shape 4: 3D DNA Double Helix with base-pair rungs
    const makeDnaHelix = () => {
      const arr = new Float32Array(particleCount * 3);
      for (let i = 0; i < particleCount; i++) {
        const mode = rand();
        if (mode < 0.7) {
          // Two intertwined backbone strands
          const strand = i % 2 === 0 ? 0 : Math.PI;
          const y = (rand() - 0.5) * 24;
          const theta = y * 0.42 + strand;
          const r = 6.2 + gauss() * 0.35;
          arr[i * 3] = Math.cos(theta) * r;
          arr[i * 3 + 1] = y + gauss() * 0.12;
          arr[i * 3 + 2] = Math.sin(theta) * r;
        } else {
          // Base-pair connecting rungs
          const rungIdx = Math.floor(rand() * 14);
          const y = -11 + (rungIdx / 13) * 22;
          const theta = y * 0.42;
          const span = (rand() * 2 - 1) * 6.0;
          arr[i * 3] = Math.cos(theta) * span + gauss() * 0.12;
          arr[i * 3 + 1] = y + gauss() * 0.12;
          arr[i * 3 + 2] = Math.sin(theta) * span + gauss() * 0.12;
        }
      }
      return arr;
    };

    // Shape 5: Orbit Ring matching the 3D metric carousel
    const makeOrbitRing = () => {
      const arr = new Float32Array(particleCount * 3);
      for (let i = 0; i < particleCount; i++) {
        const theta = rand() * TWO_PI;
        const r = 17 + gauss() * 1.5;
        arr[i * 3] = Math.cos(theta) * r;
        arr[i * 3 + 1] = gauss() * 0.5;
        arr[i * 3 + 2] = Math.sin(theta) * r;
      }
      return arr;
    };

    // Shape 6: Warp Helix Tunnel into #s6 Live Hub
    const makeWarpTunnel = () => {
      const arr = new Float32Array(particleCount * 3);
      for (let i = 0; i < particleCount; i++) {
        const z = -rand() * 155 + 25;
        const theta = rand() * TWO_PI + z * 0.06;
        const r = 7 + rand() * 3.2;
        arr[i * 3] = Math.cos(theta) * r;
        arr[i * 3 + 1] = Math.sin(theta) * r;
        arr[i * 3 + 2] = z;
      }
      return arr;
    };

    const shapes = [
      makeGalaxy(),
      makeMedallionLayers(),
      sampleCanvasShape(drawRxChip, narrow ? 22 : 29),
      sampleCanvasShape(drawShield, narrow ? 22 : 28),
      makeDnaHelix(),
      makeOrbitRing(),
      makeWarpTunnel(),
    ];

    const rndAttr = new Float32Array(particleCount);
    const dirAttr = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      rndAttr[i] = rand();
      const v = new T.Vector3(gauss(), gauss(), gauss()).normalize();
      dirAttr.set([v.x, v.y, v.z], i * 3);
    }

    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.BufferAttribute(shapes[0].slice(), 3));
    geometry.setAttribute("aFrom", new T.BufferAttribute(shapes[0].slice(), 3));
    geometry.setAttribute("aTo", new T.BufferAttribute(shapes[1].slice(), 3));
    geometry.setAttribute("aRnd", new T.BufferAttribute(rndAttr, 1));
    geometry.setAttribute("aDir", new T.BufferAttribute(dirAttr, 3));

    const uniforms = {
      uMix: { value: 0 },
      uTime: { value: 0 },
      uSize: { value: narrow ? 3.9 : 3.4 },
      uPR: { value: pr },
      uMouse: { value: new T.Vector3(999, 999, 0) },
      uHole: { value: 0 },
      uEatT: { value: 0 },
      uHyper: { value: 0 },
      uAlpha: { value: 0.78 },
      uIntro: { value: introActive ? 0 : 1 },
      uSpin: { value: 0 },
      uSpinFrom: { value: 1 },
      uPulse: { value: new T.Vector3(999, 999, 99) },
      uA: { value: new T.Color(0x2563eb) },
      uB: { value: new T.Color(0x0ea5e9) },
      uC: { value: new T.Color(0x16a34a) },
    };

    const material = new T.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 aFrom;
        attribute vec3 aTo;
        attribute float aRnd;
        attribute vec3 aDir;
        uniform float uMix, uTime, uSize, uPR, uSpin, uSpinFrom, uHole, uIntro, uEatT, uHyper;
        uniform vec3 uMouse, uPulse;
        varying float vR, vB, vF;

        vec3 spinY(vec3 p, float k) {
          float r = length(p.xz);
          float a = uSpin * k / (0.4 + r * 0.08);
          float c = cos(a), s = sin(a);
          return vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
        }

        void main() {
          float m = uMix;
          float e = m < 0.5 ? 4.0 * m * m * m : 1.0 - pow(-2.0 * m + 2.0, 3.0) / 2.0;
          vec3 p = mix(spinY(aFrom, uSpinFrom), aTo, e);

          // Cinematic swirl-in entrance
          float ic0 = clamp(uIntro / 0.24, 0.0, 1.0);
          ic0 = ic0 * ic0 * (3.0 - 2.0 * ic0);
          float u2 = clamp((uIntro - 0.24) / 0.76, 0.0, 1.0);
          float it = clamp((u2 - aRnd * 0.3) / 0.7, 0.0, 1.0);
          it = it * it * it * (it * (it * 6.0 - 15.0) + 10.0);
          float ia = (1.0 - it) * (2.4 + aRnd * 1.6);
          float ic = cos(ia), is_ = sin(ia);
          p = vec3(ic * p.x - is_ * p.z, p.y, is_ * p.x + ic * p.z) * it
              + aDir * (34.0 + aRnd * 28.0) * (1.0 - it);

          // Subtle organic breathing drift
          p.x += sin(uTime * 0.7 + aRnd * 18.0) * 0.14;
          p.y += cos(uTime * 0.6 + aRnd * 14.0) * 0.14;

          // Scroll-transition burst scatter
          float burst = sin(m * 3.14159);
          p += aDir * burst * (1.8 + aRnd * 2.4 + uHyper * 5.0);

          vec4 w = modelMatrix * vec4(p, 1.0);

          // Click shockwave ripple
          float pd = distance(w.xy, uPulse.xy);
          float waveR = uPulse.z * 26.0;
          float wave = exp(-pow(pd - waveR, 2.0) / 14.0) * max(0.0, 1.0 - uPulse.z * 0.55);
          w.xy += normalize(w.xy - uPulse.xy + vec2(0.0001)) * wave * 1.6;

          // Cursor black-hole gravity pull
          float l = distance(w.xy, uMouse.xy);
          float near = smoothstep(6.5, 1.0, l) * uHole;
          float k = fract(uEatT + aRnd * 13.0);
          float eat = near * k * k;
          w.xyz = mix(w.xyz, vec3(uMouse.xy, w.z * 0.2), eat);

          vec4 mv = viewMatrix * w;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uSize * uPR * (0.55 + aRnd * 1.1) * (32.0 / max(1.0, -mv.z))
                         * (1.0 - eat) * (0.3 + 0.7 * max(it, 1.0 - ic0)) * (1.0 + wave * 0.35);

          vR = aRnd;
          vB = burst * 0.55;
          vF = eat;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uA, uB, uC;
        uniform float uAlpha;
        varying float vR, vB, vF;

        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.14, d);
          vec3 c = vR < 0.78 ? mix(uA, uB, vR / 0.78) : uC;
          c = mix(c, uC, clamp(vB + vF * 0.55, 0.0, 1.0) * 0.55);
          gl_FragColor = vec4(c, a * uAlpha * (1.0 - vF));
        }
      `,
    });

    const group = new T.Group();
    group.add(new T.Points(geometry, material));
    scene.add(group);

    // Secondary depth starfield that stretches on fast scroll
    const starCount = lowSpec ? 650 : 3800;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      starPos[i * 3] = (rand() - 0.5) * 300;
      starPos[i * 3 + 1] = (rand() - 0.5) * 300;
      starPos[i * 3 + 2] = -rand() * 300;
    }
    const starGeo = new T.BufferGeometry();
    starGeo.setAttribute("position", new T.BufferAttribute(starPos, 3));
    const starUniforms = {
      uOff: { value: 0 },
      uWarp: { value: 0 },
      uPR: { value: pr },
    };
    const starMat = new T.ShaderMaterial({
      uniforms: starUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uOff, uWarp, uPR;
        varying float vA;
        void main() {
          vec3 p = position;
          p.z = mod(p.z + uOff, 300.0) - 260.0;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uPR * (1.2 + uWarp * 6.0) * (60.0 / max(1.0, -mv.z));
          vA = smoothstep(-260.0, -200.0, p.z);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uWarp;
        varying float vA;
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          q.y *= 1.0 + uWarp * 8.0;
          float d = length(q);
          if (d > 0.5) discard;
          vec3 col = mix(vec3(0.145, 0.388, 0.922), vec3(0.055, 0.647, 0.914), uWarp);
          gl_FragColor = vec4(col, (1.0 - d * 2.0) * vA * 0.52);
        }
      `,
    });
    scene.add(new T.Points(starGeo, starMat));

    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    handleResize();
    window.addEventListener("resize", handleResize, { signal });

    const raycaster = new T.Raycaster();
    const hitPlane = new T.Plane(new T.Vector3(0, 0, 1), 0);
    const hitVec = new T.Vector3();
    const pulseVec = new T.Vector3();
    const ndc = new T.Vector2();
    const projectPointer = (x: number, y: number, target: THREE.Vector3) => {
      ndc.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      raycaster.ray.intersectPlane(hitPlane, target);
    };

    // Tilts and horizontal shifts per section so text stays unobstructed
    const tiltX = [-0.95, 0.34, 0.05, 0.05, 0.14, 0.32, 0];
    const shiftX = [0, 1, 1, 1, 1, 0, 0];

    let centers: number[] = [];
    const measureSections = () => {
      centers = sections.map((sec) => sec.offsetTop + sec.offsetHeight / 2);
    };
    measureSections();
    const ro = new ResizeObserver(measureSections);
    sections.forEach((sec) => ro.observe(sec));

    const startTime = performance.now();
    let prevTime = startTime;
    let currentPair = -1;
    let starOff = 0;
    let spin = 0;
    let holeAmt = 0;
    let prevProgress = 0;
    let hyper = 0;
    let eatT = 0;
    let oddFrame = false;

    const smoothstep = (e0: number, e1: number, x: number) => {
      const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
      return t * t * (3 - 2 * t);
    };

    const attrFrom = geometry.attributes.aFrom as THREE.BufferAttribute;
    const attrTo = geometry.attributes.aTo as THREE.BufferAttribute;

    const renderLoop = (now: number) => {
      if (signal.aborted) return;
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;
      const tSec = now / 1000;

      // Compute continuous scroll progress across sections
      const midY = window.scrollY + window.innerHeight / 2;
      let progress = 0;
      for (let i = 0; i < centers.length - 1; i++) {
        if (midY >= centers[i]) {
          progress = Math.min(i + 1, i + (midY - centers[i]) / Math.max(1, centers[i + 1] - centers[i]));
        }
      }

      const seg = Math.max(0, Math.min(Math.floor(progress), shapes.length - 2));
      const speed = Math.abs(progress - prevProgress) / Math.max(dt, 0.001);
      prevProgress = progress;

      if (currentPair >= 0 && Math.abs(seg - currentPair) > 2) {
        hyper = 0.8;
      }
      hyper = Math.max(hyper * 0.12 ** dt, Math.min(0.8, Math.max(0, (speed - 3) / 5)));
      uniforms.uHyper.value = hyper;
      if (hyper > 0.5) warpImpulse = Math.max(warpImpulse, 0.35);

      if (seg !== currentPair) {
        currentPair = seg;
        uniforms.uSpinFrom.value = seg === 0 ? 1 : 0;
        (attrFrom.array as Float32Array).set(shapes[seg]);
        (attrTo.array as Float32Array).set(shapes[seg + 1]);
        attrFrom.needsUpdate = true;
        attrTo.needsUpdate = true;
      }

      const mix = progress >= shapes.length - 1 ? 1 : smoothstep(0.28, 0.76, progress - seg);
      const halfW = Math.tan((camera.fov * Math.PI) / 360) * camera.position.z * camera.aspect;
      const sideMult = window.innerWidth >= 900 ? 1 : 0;
      const targetX = (shiftX[seg] + (shiftX[seg + 1] - shiftX[seg]) * mix) * sideMult * halfW * 0.46;

      const heroFactor = seg === 0 ? 1 - mix : 0;
      const orbitFactor = seg === 5 ? 1 - mix : seg === 4 ? mix : 0;
      group.position.x += (targetX - group.position.x) * 0.08;
      group.position.y += (heroFactor * 2.2 - orbitFactor * 3.0 - group.position.y) * 0.1;

      uniforms.uMix.value = mix;
      uniforms.uTime.value = tSec;
      spin += dt * 0.35;
      uniforms.uSpin.value = spin;

      const mx = pointer.on ? pointer.x / window.innerWidth - 0.5 : 0;
      const my = pointer.on ? pointer.y / window.innerHeight - 0.5 : 0;
      holeAmt += ((pointer.on ? 1 : 0) - holeAmt) * 0.08;
      uniforms.uHole.value = holeAmt;
      if (pointer.on) {
        projectPointer(pointer.x, pointer.y, hitVec);
        if (uniforms.uMouse.value.x > 900) {
          uniforms.uMouse.value.copy(hitVec);
        } else {
          uniforms.uMouse.value.lerp(hitVec, 0.24);
        }
      }

      eatT += dt * 1.1;
      uniforms.uEatT.value = eatT;

      uniforms.uIntro.value = !introActive
        ? 1
        : now < introEndAt
          ? 0.24 * Math.min(1, (now - startTime) / 900)
          : 0.24 + 0.76 * Math.min(1, Math.max(0, now - introEndAt) / 2600);

      if (pulse) {
        projectPointer(pulse.x, pulse.y, pulseVec);
        const age = (now - pulse.t) / 1000;
        uniforms.uPulse.value.set(pulseVec.x, pulseVec.y, age);
        if (age > 2.6) pulse = null;
      } else {
        uniforms.uPulse.value.set(999, 999, 99);
      }

      const targetTilt = tiltX[seg] + (tiltX[seg + 1] - tiltX[seg]) * mix;
      group.rotation.x += (targetTilt + my * (0.28 + 0.28 * heroFactor) - group.rotation.x) * 0.05;
      group.rotation.y += (Math.sin(tSec * 0.24) * (0.36 - 0.18 * heroFactor) + mx * (0.48 + 0.48 * heroFactor) - group.rotation.y) * 0.05;

      const tunnelProgress = seg === shapes.length - 2 ? mix : 0;
      camera.position.z += (38 - tunnelProgress * 28 + (1 - uniforms.uIntro.value) ** 2 * 44 - camera.position.z) * 0.035;
      camera.lookAt(0, 0, -20 * tunnelProgress);

      warpImpulse = Math.max(0, warpImpulse - dt * 0.35);
      const warpAmt = warpImpulse > 0 ? Math.sin(Math.min(1, warpImpulse) * Math.PI) : 0;
      starUniforms.uWarp.value = warpAmt;
      starOff += dt * (4 + warpAmt * 250);
      starUniforms.uOff.value = starOff;

      camera.fov += (60 + warpAmt * 32 - camera.fov) * 0.1;
      camera.updateProjectionMatrix();

      if (!lowSpec || (oddFrame = !oddFrame)) {
        renderer.render(scene, camera);
      }
      glRaf = requestAnimationFrame(renderLoop);
    };

    glRaf = requestAnimationFrame(renderLoop);

    cleanups.push(() => {
      cancelAnimationFrame(glRaf);
      ro.disconnect();
      geometry.dispose();
      material.dispose();
      starGeo.dispose();
      starMat.dispose();
      renderer.dispose();
    });
  }

  return () => {
    controller.abort();
    cancelAnimationFrame(suckRaf);
    cancelAnimationFrame(glRaf);
    cleanups.forEach((fn) => fn());
  };
}
