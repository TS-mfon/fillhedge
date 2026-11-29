"use client";

import { useState } from "react";
import type { Deployment } from "../../lib/demo-deployment";
import { explorers, networkNames } from "../../lib/demo-model";
import type { MakerDeployment } from "../../lib/maker-deployment";
import { ParticleField, type ParticleStage } from "./particle-field";

const chapters = [
  {
    stage: 0, number: "01", network: "base", contract: "MakerQuoteDesk", preset: "QuoteDesk", title: "Settle the Base sale", event: "MakerQuoteFilled",
    text: "MakerQuoteDesk checks the reviewed quote revision and available inventory, transfers DemoETH to the buyer and DemoUSD to the maker, and records the sale. The event snapshots the configured minimum, eligibility decision, exact quantity, spending limit, and deadline.",
  },
  {
    stage: 1, number: "02", network: "lasna", contract: "MakerHedgeReactor", preset: "HedgeReactor", title: "Request the buyback", event: "HedgeRequested",
    text: "Omni subscribes to the Base desk and the eligible decision topic. The reactor authenticates the Lasna system and verifies the source before dispatching one callback per fill ID with the maker address, Base transaction hash, quantity, cap, and deadline.",
  },
  {
    stage: 2, number: "03", network: "unichain", contract: "MakerHedgeVault", preset: "HedgeVault", title: "Settle the Unichain result", event: "HedgeResult",
    text: "The vault checks the official callback proxy, the injected reactor address, the deadline, and the maker’s reserve. It approves a capped Uniswap v3 exact-output swap, pays the maker the DemoETH, and records one outcome per fill.",
  },
] as const;

export function ArchitectureStory({ deployment, makerDeployment }: { deployment: Deployment | null; makerDeployment: MakerDeployment | null }) {
  const [stage, setStage] = useState<ParticleStage>(0);
  const [paused, setPaused] = useState(false);
  const makerAddresses = [makerDeployment?.base.desk, makerDeployment?.lasna.reactor, makerDeployment?.unichain.vault];
  const demoAddresses = [deployment?.base.desk, deployment?.lasna.reactor, deployment?.unichain.vault];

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
          <div className="site-width fh-story-tech-title" data-particle-stage="0">
            <div>
              <h2>Contract sequence</h2>
              <button className="fh-motion-toggle" type="button" onClick={() => setPaused((value) => !value)}>
                {paused ? "Resume motion" : "Pause motion"}
              </button>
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
                  {makerAddresses[chapter.stage] ? <a href={`${explorers[chapter.network]}/address/${makerAddresses[chapter.stage]}`} target="_blank" rel="noreferrer">{chapter.contract} <span aria-hidden="true">↗</span></a> : null}
                  {demoAddresses[chapter.stage] ? <a href={`${explorers[chapter.network]}/address/${demoAddresses[chapter.stage]}`} target="_blank" rel="noreferrer">{chapter.preset} (demo) <span aria-hidden="true">↗</span></a> : null}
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
