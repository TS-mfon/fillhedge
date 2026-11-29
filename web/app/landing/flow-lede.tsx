"use client";

import { useEffect, useRef } from "react";
import { MOTION_QUERY, wordsInView } from "./type-layout.js";

const words = "A buyer pays the maker on Base. A separate purchase can restore the maker’s inventory on Unichain.".split(" ");

export function FlowLede() {
  const lede = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const node = lede.current;
    if (!node) return;
    const media = matchMedia(MOTION_QUERY);
    const children = [...node.children];
    let frame = 0;

    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        node?.toggleAttribute("data-reveal", media.matches);
        if (!node || !media.matches) return;
        const count = wordsInView(node.getBoundingClientRect().top, window.innerHeight, words.length);
        children.forEach((word, index) => word.toggleAttribute("data-revealed", index < count));
      });
    }

    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    media.addEventListener("change", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      media.removeEventListener("change", schedule);
    };
  }, []);

  return <p className="fh-flow-lede" ref={lede}>{words.map((word, index) => <span key={index}>{word}{index < words.length - 1 ? " " : ""}</span>)}</p>;
}
