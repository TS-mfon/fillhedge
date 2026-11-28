"use client";

import { useEffect, useRef } from "react";
import { MOTION_QUERY, scatterLetters } from "./type-layout.js";

export function TypeField({ copy, seed, variant }: { copy: string; seed: number; variant: "hero" | "note" }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const surface = canvas.current;
    const context = surface?.getContext("2d");
    if (!surface || !context) return;
    const layer = surface;
    const ink = context;
    const media = matchMedia(MOTION_QUERY);
    const letters = scatterLetters(copy, seed, variant === "hero" ? 175 : 72).map((glyph) => ({ ...glyph, dx: 0, dy: 0, vx: 0, vy: 0, tint: 0 }));
    let frame = 0;
    let active = true;
    let width = 0;
    let height = 0;
    let pointer: { x: number; y: number } | null = null;

    function schedule() {
      if (active && !frame) frame = requestAnimationFrame(draw);
    }

    function draw() {
      frame = 0;
      if (!width || !height) return;
      ink.clearRect(0, 0, width, height);
      const radius = variant === "hero" ? 138 : 75;
      ink.font = `${variant === "hero" ? 11 : 10}px "IBM Plex Mono Landing", monospace`;
      ink.textAlign = "center";
      ink.textBaseline = "middle";
      let moving = false;
      for (const glyph of letters) {
        const x = glyph.x * width;
        const y = glyph.y * height;
        const ax = pointer ? x - pointer.x : 0;
        const ay = pointer ? y - pointer.y : 0;
        const gap = Math.hypot(ax, ay);
        const weight = pointer ? Math.max(0, 1 - gap / radius) : 0;
        const force = weight * weight * radius * 0.72 / Math.max(1, gap);
        const errorX = ax * force - glyph.dx;
        const errorY = ay * force - glyph.dy;
        glyph.vx = (glyph.vx + errorX * 0.14) * 0.73;
        glyph.vy = (glyph.vy + errorY * 0.14) * 0.73;
        glyph.dx += glyph.vx;
        glyph.dy += glyph.vy;
        glyph.tint += (weight - glyph.tint) * 0.27;
        moving ||= Math.abs(errorX) + Math.abs(errorY) + Math.abs(glyph.vx) + Math.abs(glyph.vy) + Math.abs(weight - glyph.tint) > 0.055;
        const green = glyph.tint * 1.55;
        ink.fillStyle = green > 0.08 ? `rgba(0,255,31,${Math.min(0.9, glyph.alpha + green)})` : `rgba(218,225,216,${glyph.alpha})`;
        ink.fillText(glyph.letter, x + glyph.dx, y + glyph.dy);
      }
      layer.dataset.painted = "true";
      if (moving && media.matches) schedule();
    }

    function resize() {
      const box = layer.getBoundingClientRect();
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      width = box.width;
      height = box.height;
      layer.width = Math.round(width * dpr);
      layer.height = Math.round(height * dpr);
      ink.setTransform(dpr, 0, 0, dpr, 0, 0);
      schedule();
    }

    function clear() {
      if (!pointer) return;
      pointer = null;
      schedule();
    }

    function move(event: PointerEvent) {
      if (!media.matches || event.pointerType === "touch") return;
      const box = layer.getBoundingClientRect();
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      if (x < 0 || y < 0 || x > box.width || y > box.height) return clear();
      pointer = { x, y };
      schedule();
    }

    function changeMotion() {
      pointer = null;
      for (const glyph of letters) glyph.dx = glyph.dy = glyph.vx = glyph.vy = glyph.tint = 0;
      schedule();
    }

    const observer = new ResizeObserver(resize);
    observer.observe(layer);
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("scroll", clear, { passive: true });
    window.addEventListener("blur", clear);
    document.documentElement.addEventListener("pointerleave", clear);
    media.addEventListener("change", changeMotion);
    void document.fonts.ready.then(schedule);
    resize();

    return () => {
      active = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("scroll", clear);
      window.removeEventListener("blur", clear);
      document.documentElement.removeEventListener("pointerleave", clear);
      media.removeEventListener("change", changeMotion);
    };
  }, [copy, seed, variant]);

  return (
    <div className={`fh-type-field fh-type-${variant}`} aria-hidden="true" data-type-seed={seed}>
      <canvas ref={canvas} />
      <span className="fh-type-static">
        {scatterLetters(copy, seed, variant === "hero" ? 28 : 16).map(({ letter, x, y }, index) => (
          <span key={index} style={{ left: `${x * 100}%`, top: `${y * 100}%` }}>{letter}</span>
        ))}
      </span>
    </div>
  );
}
