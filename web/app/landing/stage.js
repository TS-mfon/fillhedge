import Lenis from "lenis";
import { sceneAt } from "./choreography.js";
import { createScene } from "./objects.js";

function center(element, offset) {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 + offset, width: box.width };
}

function section(element, scroll) {
  const box = element.getBoundingClientRect();
  return { top: box.top + scroll, height: box.height };
}

export function attachStage(root) {
  const select = (name) => root.querySelector(`[data-motion-${name}]`);
  const header = root.querySelector("header");
  const canvas = select("canvas");
  const hero = select("hero");
  const prints = select("prints");
  const dock = select("dock");
  const flow = select("flow");
  const technical = select("technical");
  const book = select("book");
  const specs = select("specs");
  const letter = select("letter");
  const slots = Array.from(root.querySelectorAll("[data-motion-disc]"));
  if (![canvas, hero, prints, dock, flow, technical, book, specs, letter].every(Boolean) || slots.length !== 5) return null;
  const artwork = [root.dataset.motionCover, root.dataset.motionInside];
  const details = slots.map(({ dataset }) => ({ name: dataset.stage, image: dataset.image, color: dataset.color }));
  let stopped = false;
  let runtime = null;
  let lenis = null;
  const controller = new AbortController();
  let request = 0;
  let last = 0;
  let smoothScroll = window.scrollY;
  let viewport = { width: 0, height: 0 };

  function schedule() {
    if (!stopped && request === 0) request = requestAnimationFrame(update);
  }

  function update(now) {
    request = 0;
    const position = window.scrollY;
    const { clientWidth: width, clientHeight: height } = document.documentElement;
    if (!runtime) return;

    const frames = last ? Math.max(0.5, Math.min(5, (now - last) / (1000 / 60))) : 1;
    last = now;
    smoothScroll = lenis ? position : smoothScroll + (position - smoothScroll) * (1 - Math.pow(1 - 0.12, frames));
    if (Math.abs(position - smoothScroll) < 0.35) smoothScroll = position;

    if (viewport.width !== width || viewport.height !== height) {
      viewport = { width, height };
      runtime.resize(viewport);
    }

    const offset = position - smoothScroll;
    const layout = {
      ...viewport,
      header: header?.offsetHeight ?? 68,
      hero: section(hero, position), flow: section(flow, position),
      technical: section(technical, position), specs: section(specs, position),
      prints: center(prints, offset), dock: center(dock, offset), book: center(book, offset), letter: center(letter, offset),
      slots: slots.map((slot) => center(slot, offset)),
    };
    try {
      runtime.draw(sceneAt(smoothScroll, layout, 3), viewport);
    } catch {
      restorePrints();
    }
    if (smoothScroll !== position) schedule();
  }

  function restorePrints() {
    controller.abort();
    lenis?.destroy();
    lenis = null;
    runtime?.dispose();
    runtime = null;
    delete root.dataset.fhMotion;
  }

  function onContextLost(event) {
    event.preventDefault();
    restorePrints();
  }

  try {
    runtime = createScene(canvas, details, artwork, controller.signal, schedule);
  } catch {
    restorePrints();
    return null;
  }
  root.dataset.fhMotion = "ready";
  try {
    lenis = new Lenis({ lerp: 0.12, autoRaf: true, smoothWheel: true, syncTouch: false, anchors: true });
  } catch {
    // Native scrolling continues with the same scene poses.
  }

  const observer = new ResizeObserver(schedule);
  observer.observe(root);
  canvas.addEventListener("webglcontextlost", onContextLost);
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule, { passive: true });
  schedule();

  return () => {
    stopped = true;
    cancelAnimationFrame(request);
    restorePrints();
    observer.disconnect();
    canvas.removeEventListener("webglcontextlost", onContextLost);
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
  };
}
