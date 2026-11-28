import Link from "next/link";
import type { CSSProperties } from "react";
import { SiteHeader } from "../components/site-header";
import type { Deployment } from "../../lib/demo-deployment";
import { explorers, networkNames, quoteScenarios } from "../../lib/demo-model";
import { artwork, stages } from "./content";
import { FlowLede } from "./flow-lede";
import { LandingMotion } from "./landing-motion";
import { TechnicalDetails } from "./technical-details";
import { TypeField } from "./type-field";
import "./landing.css";

const scenarioCopy = [
  "Budget up to 2,030 DemoUSD for a 1 DemoETH buyback.",
  "Cap the same buyback at 1,950 DemoUSD to demonstrate a refusal.",
];

export function Landing({ deployment }: { deployment: Deployment | null }) {
  const contracts = deployment ? [
    { label: "Quote desk", network: "base", address: deployment.base.desk },
    { label: "Reactive contract", network: "lasna", address: deployment.lasna.reactor },
    { label: "Hedge vault", network: "unichain", address: deployment.unichain.vault },
  ] as const : [];

  return (
    <div className="fh-landing" data-fh-landing data-motion-cover={artwork.pinwheel} data-motion-inside={artwork.bookletInside}>
      <SiteHeader current="home" />
      <div className="fh-progress" aria-hidden="true"><div data-motion-progress /></div>
      <canvas className="fh-scene" data-motion-canvas aria-hidden="true" />
      <main id="main" tabIndex={-1}>
        <section className="fh-hero" data-motion-hero aria-labelledby="landing-title">
          <div className="fh-hero-intro fh-wrap">
            <TypeField seed={3} variant="hero" copy="FillHedge. Replace the inventory you just sold. Quote, sale, relay, buyback, receipt." />
            <p className="fh-path">Base Sepolia <span>↗</span> Reactive Lasna <span>↗</span> Unichain Sepolia</p>
            <h1 id="landing-title">FillHedge</h1>
            <div className="fh-hero-prints" data-motion-prints aria-hidden="true">
              {stages.map((stage, index) => <PrintDisc key={stage.name} stage={stage} index={index} />)}
            </div>
            <div className="fh-hero-lead">
              <p className="fh-guard">Replace the inventory you just sold.</p>
              <p>A Base fill triggers a Reactive request to buy back the same amount on Unichain.</p>
              <div className="fh-hero-actions">
                <a href="#flow" className="fh-jump">Follow the fill <span aria-hidden="true">↓</span></a>
                <Link href="/maker" className="fh-jump">Set your hedge rules <span aria-hidden="true">↗</span></Link>
              </div>
            </div>
          </div>
          <div className="fh-wrap fh-hero-dock">
            <div><p className="fh-kicker">The demo</p><h2>Set the cap. See what settles.</h2></div>
            <Link href="/app" className="fh-primary"><span data-motion-dock className="fh-dock-slot" aria-hidden="true" />Open trading desk <span aria-hidden="true">↗</span></Link>
          </div>
        </section>

        <section className="fh-flow" id="flow" data-motion-flow aria-labelledby="flow-title">
          <div className="fh-wrap fh-section-inner">
            <div className="fh-section-heading">
              <h2 id="flow-title">One fill.<br />Five stages.</h2>
              <FlowLede />
            </div>
            <ol className="fh-flow-list">
              {stages.map((stage, index) => (
                <li key={stage.name}>
                  <div className="fh-flow-art" data-motion-disc data-stage={stage.name} data-image={artwork[stage.art]} data-color={stage.color}>
                    <PrintDisc stage={stage} index={index} />
                  </div>
                  <div className="fh-flow-meta"><span className="fh-kicker">0{index + 1}</span><span>{stage.chain}</span></div>
                  <h3>{stage.name}</h3>
                  <p>{stage.text}</p>
                </li>
              ))}
            </ol>
            <dl className="fh-flow-stats">
              <div><dt>DemoETH per fill</dt><dd>1</dd></div>
              <div><dt>Transaction receipts</dt><dd>3</dd></div>
              <div><dt>Hedge deadline</dt><dd>10s</dd></div>
            </dl>
          </div>
        </section>

        <section className="fh-technical" data-motion-technical aria-labelledby="technical-title">
          <div className="fh-pinned fh-wrap">
            <div className="fh-technical-copy">
              <p className="fh-kicker">Inside the hedge</p>
              <h2 id="technical-title">Open the mechanism.</h2>
              <p className="fh-section-lead">A funded vault, an authorized callback, and a deadline on every buyback.</p>
              <TechnicalDetails contracts={contracts.map(({ label, network, address }) => ({ label, network: networkNames[network], address, url: `${explorers[network]}/address/${address}` }))} />
              <Link href="/architecture" className="fh-jump">Explore architecture <span aria-hidden="true">↗</span></Link>
            </div>
            <div className="fh-technical-art" data-motion-book aria-hidden="true">
              <div className="fh-static-book" style={{ "--book-cover": `url("${artwork.pinwheel}")`, "--book-inside": `url("${artwork.bookletInside}")` } as CSSProperties}>
                <span>FillHedge</span>
                <PrintDisc stage={stages[4]} index={4} />
              </div>
            </div>
          </div>
        </section>

        <section className="fh-specs" data-motion-specs aria-labelledby="specs-title">
          <div className="fh-pinned fh-wrap">
            <div className="fh-specs-copy">
              <p className="fh-kicker">Demo specifications</p>
              <h2 id="specs-title">A price.<br />A limit.</h2>
              <dl className="fh-metrics">
                <div><dt>DemoETH sold</dt><dd>1</dd></div>
                <div><dt>DemoUSD proceeds</dt><dd>2,050</dd></div>
                <div><dt>Hedge window</dt><dd>10s</dd></div>
              </dl>
              <ul className="fh-scenarios">
                {quoteScenarios.map((scenario, index) => <li key={scenario.id}><strong>{scenario.title}</strong><p>{scenarioCopy[index]}</p></li>)}
              </ul>
              <ul className="fh-chain-ids" aria-label="Testnet chain IDs">
                <li>Base Sepolia <code>84532</code></li>
                <li>Reactive Lasna <code>5318007</code></li>
                <li>Unichain Sepolia <code>1301</code></li>
              </ul>
              <Link href="/evidence" className="fh-jump">View receipts and results <span aria-hidden="true">↗</span></Link>
            </div>
            <div className="fh-letter" aria-hidden="true">
              <span>F</span>
              <div data-motion-letter className="fh-letter-slot" />
            </div>
          </div>
        </section>
      </main>

      <footer className="fh-footer"><div className="fh-wrap"><p>FillHedge</p><Link href="/app" className="fh-jump">Open trading desk <span aria-hidden="true">↗</span></Link></div></footer>
      <LandingMotion />
    </div>
  );
}

function PrintDisc({ stage, index }: { stage: (typeof stages)[number]; index: number }) {
  const style = { "--disc-color": stage.color, "--disc-image": `url("${artwork[stage.art]}")` } as CSSProperties;
  return <span className="fh-print-disc" aria-hidden="true" data-disc-index={index} style={style}><span>0{index + 1}</span><strong>{stage.name}</strong></span>;
}
