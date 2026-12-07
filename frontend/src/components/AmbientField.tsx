import { useEffect, useRef } from 'react';

/**
 * Subtle MOX-inspired ambient canvas backdrop with soft drifting indigo/gold orbs
 * and a delicate iridescent wave along the bottom edge.
 */
export function AmbientField() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const start = performance.now();

    const render = (now: number) => {
      const t = reducedMotion ? 0 : (now - start) * 0.00045;
      ctx.clearRect(0, 0, width, height);

      // Soft indigo glow (top-right)
      const x1 = width * (0.76 + Math.sin(t * 0.9) * 0.08);
      const y1 = height * (0.2 + Math.cos(t * 0.7) * 0.06);
      const g1 = ctx.createRadialGradient(x1, y1, 0, x1, y1, Math.max(width, height) * 0.52);
      g1.addColorStop(0, 'rgba(76, 110, 245, 0.16)');
      g1.addColorStop(0.5, 'rgba(116, 143, 252, 0.06)');
      g1.addColorStop(1, 'rgba(13, 15, 23, 0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, width, height);

      // Warm champagne/gold glow (bottom-left)
      const x2 = width * (0.22 + Math.cos(t * 0.8) * 0.08);
      const y2 = height * (0.82 + Math.sin(t * 0.6) * 0.05);
      const g2 = ctx.createRadialGradient(x2, y2, 0, x2, y2, Math.max(width, height) * 0.45);
      g2.addColorStop(0, 'rgba(233, 196, 106, 0.10)');
      g2.addColorStop(0.55, 'rgba(94, 234, 212, 0.04)');
      g2.addColorStop(1, 'rgba(13, 15, 23, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, width, height);

      // Subtle iridescent liquid ribbon near bottom
      const waveBaseY = height - 42;
      const step = Math.max(12, Math.floor(width / 90));
      ctx.beginPath();
      for (let x = 0; x <= width + step; x += step) {
        const nx = x / Math.max(width, 1);
        const y =
          waveBaseY +
          Math.sin(nx * 5.0 + t * 2.2) * 8 +
          Math.cos(nx * 9.0 - t * 1.4) * 4;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const lineGrad = ctx.createLinearGradient(0, 0, width, 0);
      lineGrad.addColorStop(0, 'rgba(76, 110, 245, 0)');
      lineGrad.addColorStop(0.3, 'rgba(116, 143, 252, 0.25)');
      lineGrad.addColorStop(0.55, 'rgba(233, 196, 106, 0.28)');
      lineGrad.addColorStop(0.8, 'rgba(94, 234, 212, 0.22)');
      lineGrad.addColorStop(1, 'rgba(76, 110, 245, 0)');
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      if (!reducedMotion) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
    />
  );
}
