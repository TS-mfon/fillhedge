import Link from "next/link";
import type { CSSProperties } from "react";
import { SiteHeader } from "../components/site-header";
import { artwork, stages } from "./content";
import { FlowLede } from "./flow-lede";
import { LandingMotion } from "./landing-motion";
import { TechnicalDetails } from "./technical-details";
import { TypeField } from "./type-field";
import "./landing.css";

export function Landing() {
  return (
    <div className="fh-landing" data-fh-landing data-motion-cover={artwork.pinwheel} data-motion-inside={artwork.bookletInside}>
      <SiteHeader current="home" />
      <div className="fh-progress" aria-hidden="true"><div data-motion-progress /></div>
      <canvas className="fh-scene" data-motion-canvas aria-hidden="true" />
      <main id="main" tabIndex={-1}>
        <section className="fh-hero" data-motion-hero aria-labelledby="landing-title">
          <div className="fh-hero-intro fh-wrap">
            <TypeField seed={3} variant="hero" copy="FillHedge. Maker lists. Buyer purchases. Reactive detects. Buyback attempted. Maker reviews the result." />
            <p className="fh-path">Base Sepolia <span>↗</span> Reactive Lasna <span>↗</span> Unichain Sepolia</p>
            <h1 id="landing-title">FillHedge</h1>
            <div className="fh-hero-lead">
              <p className="fh-guard">Automate your cross-chain inventory buybacks.</p>
              <p>Sell inventory on one network. FillHedge tries to buy back the same amount on another, within the limit you set.</p>
              <div className="fh-hero-actions">
                <Link href="/maker" className="fh-primary">Create a Maker Listing <span aria-hidden="true">↗</span></Link>
                <Link href="/marketplace" className="fh-jump">Explore Listings <span aria-hidden="true">↗</span></Link>
                <Link href="/app" className="fh-jump">Try Interactive Demo <span aria-hidden="true">↗</span></Link>
              </div>
            </div>
            <div className="fh-hero-prints" data-motion-prints aria-hidden="true">
              {stages.map((stage, index) => <PrintDisc key={stage.name} stage={stage} index={index} />)}
            </div>
          </div>
          <div className="fh-wrap fh-hero-dock">
            <h2>See a sale and buyback in action.</h2>
            <Link href="/app" className="fh-primary"><span data-motion-dock className="fh-dock-slot" aria-hidden="true" />Try Interactive Demo <span aria-hidden="true">↗</span></Link>
          </div>
        </section>

        <section className="fh-flow" id="flow" data-motion-flow aria-labelledby="flow-title">
          <div className="fh-wrap fh-section-inner">
            <div className="fh-section-heading">
              <h2 id="flow-title">From listing<br />to buyback.</h2>
              <FlowLede />
            </div>
            <ol className="fh-flow-list">
              {stages.map((stage, index) => (
                <li key={stage.name}>
                  <div className="fh-flow-art" data-motion-disc data-stage={stage.name} data-image={artwork[stage.art]} data-color={stage.color}>
                    <PrintDisc stage={stage} index={index} />
                  </div>
                  <div className="fh-flow-meta"><span>{stage.chain}</span></div>
                  <h3>{stage.name}</h3>
                  <p>{stage.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="fh-technical" data-motion-technical aria-labelledby="technical-title">
          <div className="fh-pinned fh-wrap">
            <div className="fh-technical-copy">
              <h2 id="technical-title">Set your buyback rules.</h2>
              <p className="fh-section-lead">Choose which sales qualify, how much to spend, and how long the buyback can take.</p>
              <TechnicalDetails />
              <Link href="/architecture" className="fh-jump">How it works <span aria-hidden="true">↗</span></Link>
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
              <p className="fh-kicker">Try a demonstration</p>
              <h2 id="specs-title">Same sale.<br />Two limits.</h2>
              <dl className="fh-metrics">
                <div><dt>DemoETH sold</dt><dd>1</dd></div>
                <div><dt>DemoUSD the maker receives</dt><dd>2,050</dd></div>
                <div><dt>Time to buy back</dt><dd>10s</dd></div>
              </dl>
              <ul className="fh-scenarios">
                <li><strong>Profitable Buyback</strong><p>A 2,030 DemoUSD limit is designed to allow a buyback at the example pool’s starting price.</p></li>
                <li><strong>Slippage Protection</strong><p>A 1,950 DemoUSD limit demonstrates how the sale can settle while the buyback spends zero.</p></li>
              </ul>
              <Link href="/activity" className="fh-jump">Check a past sale <span aria-hidden="true">↗</span></Link>
            </div>
            <div className="fh-letter" aria-hidden="true">
              <span>F</span>
              <div data-motion-letter className="fh-letter-slot" />
            </div>
          </div>
        </section>
      </main>

      <footer className="fh-footer"><div className="fh-wrap"><p>FillHedge</p><Link href="/app" className="fh-jump">Try Interactive Demo <span aria-hidden="true">↗</span></Link></div></footer>
      <LandingMotion />
    </div>
  );
}

function PrintDisc({ stage, index }: { stage: (typeof stages)[number]; index: number }) {
  const style = { "--disc-color": stage.color, "--disc-image": `url("${artwork[stage.art]}")` } as CSSProperties;
  return <span className="fh-print-disc" aria-hidden="true" data-disc-index={index} style={style}><span>0{index + 1}</span><strong>{stage.name}</strong></span>;
}
