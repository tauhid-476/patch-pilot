"use client";

import { useEffect, useRef } from "react";

const PERIOD_SECONDS = 20;
const TAU = Math.PI * 2;

// PatchPilot Signal Lime (#d4f24e) over Graphite (#090b0d)
const LIME = { r: 212, g: 242, b: 78 };
const BG = { r: 9, g: 11, b: 13 };

type Firefly = {
  x: number;
  y: number;
  k: number;
  r: number;
  ph: number;
  sz: number;
};

/** Deterministic firefly field so loops stay consistent without runtime randomness. */
function createFireflies(count: number): Firefly[] {
  let seed = 0x5f3759df;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  return Array.from({ length: count }, () => ({
    x: next(),
    y: next(),
    k: 1 + Math.floor(next() * 3),
    r: 0.05 + next() * 0.1,
    ph: next() * TAU,
    sz: 1 + next() * 1.8,
  }));
}

const FIREFLIES = createFireflies(40);

export function VerificationLattice() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const offscreen = document.createElement("canvas");
    const octx = offscreen.getContext("2d");
    if (!octx) return;

    let width = 0;
    let height = 0;
    let fieldW = 0;
    let fieldH = 0;
    let imageData: ImageData | null = null;
    let rafId = 0;

    const resize = () => {
      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (cw <= 0 || ch <= 0) {
        width = 0;
        height = 0;
        imageData = null;
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = cw;
      height = ch;
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const scale = Math.max(2, Math.round(Math.max(cw, ch) / 320));
      fieldW = Math.ceil(cw / scale);
      fieldH = Math.ceil(ch / scale);
      offscreen.width = fieldW;
      offscreen.height = fieldH;
      imageData = octx.createImageData(fieldW, fieldH);
    };

    const draw = (ms: number) => {
      if (!imageData || width <= 0 || height <= 0) return;

      const t = (ms / 1000) % PERIOD_SECONDS;
      const u = (t / PERIOD_SECONDS) * TAU;
      const aspect = width / height;
      const cx = 0.5 + 0.25 * Math.cos(u);
      const cy = 0.5 + 0.25 * Math.sin(u);
      const data = imageData.data;

      for (let j = 0; j < fieldH; j++) {
        const ny = j / fieldH;
        for (let i = 0; i < fieldW; i++) {
          const nx = (i / fieldW) * aspect;
          const dx = nx - cx * aspect;
          const dy = ny - cy;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const f =
            Math.sin(nx * 3.2 + u) +
            Math.sin(ny * 4.1 - u) +
            Math.sin((nx + ny) * 2.6 + 2 * u) +
            Math.sin(dist * 7 - u * 2) * 1.2;
          const v = f * 1.1;
          const fr = v - Math.floor(v);
          const edge = Math.min(fr, 1 - fr);
          const line = Math.max(0, 1 - edge / 0.07);
          const glow = Math.exp(-dist * dist * 3.2);
          const alpha = Math.min(1, line * (0.1 + 0.9 * glow) + glow * 0.1);
          const idx = (j * fieldW + i) * 4;

          data[idx] = BG.r + (LIME.r - BG.r) * alpha;
          data[idx + 1] = BG.g + (LIME.g - BG.g) * alpha;
          data[idx + 2] = BG.b + (LIME.b - BG.b) * alpha;
          data[idx + 3] = 255;
        }
      }

      octx.putImageData(imageData, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(offscreen, 0, 0, width, height);

      // Expanding ripple rings from the moving glow center
      const gx = cx * width;
      const gy = cy * height;
      const maxDim = Math.max(width, height);
      for (let n = 0; n < 3; n++) {
        const q = ((t / PERIOD_SECONDS) * 2 + n / 3) % 1;
        ctx.strokeStyle = `rgba(${LIME.r},${LIME.g},${LIME.b},${0.28 * (1 - q)})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(gx, gy, q * maxDim * 0.55, 0, TAU);
        ctx.stroke();
      }

      // Orbiting fireflies
      ctx.globalCompositeOperation = "lighter";
      for (const p of FIREFLIES) {
        const x = (p.x + p.r * Math.cos(u * p.k + p.ph)) * width;
        const y = (p.y + p.r * Math.sin(u * p.k + p.ph)) * height;
        const twinkle = 0.5 + 0.5 * Math.sin(u * p.k * 2 + p.ph);
        const radius = p.sz * 6;
        const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
        grad.addColorStop(0, `rgba(${LIME.r},${LIME.g},${LIME.b},${0.6 * twinkle})`);
        grad.addColorStop(1, `rgba(${LIME.r},${LIME.g},${LIME.b},0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      }
      ctx.globalCompositeOperation = "source-over";

      // Soft edge vignette blending into #090b0d
      const vignette = ctx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.35,
        width / 2,
        height / 2,
        maxDim * 0.75,
      );
      vignette.addColorStop(0, `rgba(${BG.r},${BG.g},${BG.b},0)`);
      vignette.addColorStop(1, `rgba(${BG.r},${BG.g},${BG.b},0.78)`);
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
    };

    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    const startLoop = () => {
      cancelAnimationFrame(rafId);
      if (mediaQuery.matches) {
        draw(5000);
        return;
      }
      const tick = (now: number) => {
        draw(now);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    };

    const observer = new ResizeObserver(() => {
      resize();
      if (mediaQuery.matches) draw(5000);
    });

    resize();
    observer.observe(canvas);
    startLoop();
    mediaQuery.addEventListener("change", startLoop);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      mediaQuery.removeEventListener("change", startLoop);
    };
  }, []);

  return (
    <div className="relative h-full min-h-dvh w-full overflow-hidden bg-ink-950">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block h-full w-full"
      />
    </div>
  );
}
