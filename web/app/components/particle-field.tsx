"use client";

import { useEffect, useRef } from "react";

export type ParticleStage = 0 | 1 | 2;

type Scene = {
  setStage: (stage: ParticleStage) => void;
  setPaused: (paused: boolean) => void;
  dispose: () => void;
};
const shapes = ["pavilion", "dome", "column"];

export function ParticleField({ stage, paused = false, followScroll = false, onStageChange }: {
  stage: ParticleStage;
  paused?: boolean;
  followScroll?: boolean;
  onStageChange?: (stage: ParticleStage) => void;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const scene = useRef<Scene | null>(null);
  const configuration = useRef({ stage, paused });

  useEffect(() => {
    configuration.current = { stage, paused };
    scene.current?.setPaused(paused || !followScroll);
    scene.current?.setStage(stage);
  }, [stage, paused, followScroll]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let controller = new AbortController();

    async function syncMotion() {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      scene.current?.dispose();
      scene.current = null;
      if (preference.matches || !element) return;

      try {
        const module = await import("./particle-renderer.js");
        if (signal.aborted) return;
        const pending = await module.createParticleField(element, configuration.current.stage, configuration.current.paused, followScroll, signal);
        if (signal.aborted) {
          pending?.dispose();
          return;
        }
        scene.current = pending;
        pending?.setStage(configuration.current.stage);
        pending?.setPaused(configuration.current.paused || !followScroll);
      } catch {
        // The local mask remains visible if WebGL or the enhanced module is unavailable.
      }
    }

    const start = window.setTimeout(syncMotion, followScroll ? 0 : 1400);
    preference.addEventListener("change", syncMotion);
    return () => {
      window.clearTimeout(start);
      controller.abort();
      preference.removeEventListener("change", syncMotion);
      scene.current?.dispose();
      scene.current = null;
    };
  }, [followScroll]);

  useEffect(() => {
    if (!followScroll || !onStageChange) return;
    const story = host.current?.closest(".fh-story");
    if (!story) return;
    const sections = Array.from(story.querySelectorAll<HTMLElement>("[data-particle-stage]"));
    let frame = 0;
    let previous: ParticleStage | null = null;

    function update() {
      frame = 0;
      let stage: ParticleStage = 0;
      const readingLine = window.innerHeight * 0.56;
      for (const section of sections) {
        const value = section.dataset.particleStage;
        if (section.getBoundingClientRect().top <= readingLine && (value === "1" || value === "2")) stage = Number(value) as ParticleStage;
      }
      if (previous === stage) return;
      previous = stage;
      onStageChange?.(stage);
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }

    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [followScroll, onStageChange]);

  return (
    <div className="fh-particle-field" data-stage={stage} ref={host} aria-hidden="true">
      <span className={`fh-particle-placeholder fh-particle-${shapes[stage]}`} />
    </div>
  );
}
