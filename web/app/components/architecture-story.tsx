"use client";

import { useState } from "react";
import type { Deployment } from "../../lib/demo-deployment";
import { explorers, networkNames } from "../../lib/demo-model";
import { ParticleField, type ParticleStage } from "./particle-field";

const chapters = [
  {
    stage: 0, number: "01", network: "base", contract: "QuoteDesk", title: "Fill the quote", event: "QuoteFilled",
    text: "QuoteDesk transfers 1 DemoETH to the buyer and 2,050 DemoUSD from the buyer to the market maker. The fill event carries the unique fill ID, exact buyback size, spend cap, and a ten-second deadline.",
  },
  {
    stage: 1, number: "02", network: "lasna", contract: "HedgeReactor", title: "Relay the fill", event: "HedgeRequested",
    text: "HedgeReactor only accepts logs from the Lasna system and checks the source chain, desk address, and event signature. It sends one Omni callback per fill ID with the original transaction hash, buyback size, cap, and deadline.",
  },
  {
    stage: 2, number: "03", network: "unichain", contract: "HedgeVault", title: "Buy it back", event: "HedgeResult",
    text: "HedgeVault authenticates the Omni proxy and requesting reactor, then checks the deadline, reserve, and fill ID. Its capped exact-output swap sends 1 DemoETH directly to the market maker and records one outcome per fill.",
  },
] as const;

export function ArchitectureStory({ deployment }: { deployment: Deployment | null }) {
  const [stage, setStage] = useState<ParticleStage>(0);
  const [paused, setPaused] = useState(false);
  const addresses = [deployment?.base.desk, deployment?.lasna.reactor, deployment?.unichain.vault];

  return (
    <>
      <div className="fh-story">
        <div className="fh-story-art">
          <div className="fh-story-sticky">
            <div className="fh-story-framing" aria-hidden="true"><span /><span /><span /><span /></div>
            <ParticleField stage={stage} followScroll paused={paused} onStageChange={setStage} />
            <div className="fh-story-caption" aria-hidden="true"><span>{chapters[stage].number} / 03</span><span>{networkNames[chapters[stage].network]}</span></div>
          </div>
        </div>

        <div className="fh-story-content">
          <div className="site-width fh-story-hero fh-story-section" data-particle-stage="0">
            <div>
              <p className="fh-eyebrow">Cross-chain architecture</p>
              <h1 aria-label="Follow the fill.">
                <span className="fh-reveal-line" aria-hidden="true"><span>Follow</span></span>
                <span className="fh-reveal-line" aria-hidden="true"><span className="fh-outline">the fill.</span></span>
              </h1>
              <p className="fh-story-lede">A filled quote on Base starts an inventory buyback on Unichain. Reactive carries the instruction between them.</p>
              <div className="fh-story-actions">
                <a className="fh-link-secondary" href="#base-fill">See how it works <span aria-hidden="true">↓</span></a>
                <button className="fh-motion-toggle" type="button" onClick={() => setPaused((value) => !value)}>
                  {paused ? "Resume motion" : "Pause motion"}
                </button>
              </div>
            </div>
          </div>

          {chapters.map((chapter) => (
            <section key={chapter.stage} id={chapter.stage === 0 ? "base-fill" : undefined} className="site-width fh-story-chapter fh-story-section"
              data-particle-stage={chapter.stage} aria-labelledby={`architecture-step-${chapter.stage}`}>
              <div className="fh-chapter-copy">
                <p className="fh-chapter-index"><span>{chapter.number}</span>{networkNames[chapter.network]}</p>
                <h2 id={`architecture-step-${chapter.stage}`} className="fh-reveal-line"><span>{chapter.title}</span></h2>
                <p className="fh-chapter-description">{chapter.text}</p>
                <div className="fh-chapter-links">
                  <span className="fh-event-label"><span aria-hidden="true" /><code>{chapter.event}</code></span>
                  <a href={addresses[chapter.stage] ? `${explorers[chapter.network]}/address/${addresses[chapter.stage]}` : explorers[chapter.network]} target="_blank" rel="noreferrer">
                    {addresses[chapter.stage] ? `View ${chapter.contract}` : "Open explorer"} <span aria-hidden="true">↗</span>
                  </a>
                </div>
              </div>
            </section>
          ))}
        </div>
      </div>

      <div className={`fh-story-marquee${paused ? " is-paused" : ""}`} aria-hidden="true">
        <div>
          {[0, 1].map((copy) => (
            <span className="fh-marquee-sequence" key={copy}>
              {chapters.map((chapter) => <span key={chapter.stage}>{networkNames[chapter.network]}<i>↗</i></span>)}
            </span>
          ))}
        </div>
      </div>
    </>
  );
}
