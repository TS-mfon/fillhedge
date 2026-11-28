"use client";

import { useEffect } from "react";
import { MOTION_QUERY } from "./type-layout.js";

export function LandingMotion() {
  useEffect(() => {
    const landing = document.querySelector<HTMLElement>("[data-fh-landing]");
    const bar = landing?.querySelector<HTMLElement>("[data-motion-progress]");
    if (!landing || !bar) return;

    const root = landing;
    const progress = bar;
    const mode = matchMedia(MOTION_QUERY);
    let cancelStage: (() => void) | null = null;
    let generation = 0;
    let frame = 0;

    function updateProgress() {
      frame = 0;
      const { scrollHeight, clientHeight } = document.documentElement;
      const scrollable = Math.max(1, scrollHeight - clientHeight);
      progress.style.transform = `scaleX(${Math.min(1, Math.max(0, window.scrollY / scrollable))})`;
    }

    function scheduleProgress() {
      if (!frame) frame = requestAnimationFrame(updateProgress);
    }

    function configureStage() {
      generation += 1;
      const attempt = generation;
      cancelStage?.();
      cancelStage = null;
      if (!mode.matches || !window.WebGL2RenderingContext) return;
      void import("./stage.js").then(({ attachStage }) => {
        if (attempt === generation && root.isConnected && window.scrollY <= window.innerHeight) cancelStage = attachStage(root);
      }).catch(() => {
        // The printed artwork is already visible if the optional scene fails to load.
      });
    }

    const observer = new ResizeObserver(scheduleProgress);
    observer.observe(root);
    window.addEventListener("scroll", scheduleProgress, { passive: true });
    mode.addEventListener("change", configureStage);
    scheduleProgress();
    configureStage();

    return () => {
      generation += 1;
      cancelStage?.();
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", scheduleProgress);
      mode.removeEventListener("change", configureStage);
    };
  }, []);

  return null;
}
