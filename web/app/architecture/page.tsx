import type { Metadata } from "next";
import Link from "next/link";
import { ArchitectureStory } from "../components/architecture-story";
import { SiteHeader } from "../components/site-header";
import { getDeployment } from "../../lib/demo-deployment";
import { getMakerDeployment } from "../../lib/maker-deployment";

export const metadata: Metadata = {
  title: "How it works | FillHedge",
  description: "Follow a sale from the maker’s listing to the buyer’s purchase and the automated buyback.",
};

const steps = [
  { actor: "Maker · Base Sepolia", title: "List the inventory", text: "Choose an amount to sell, set the price, and decide which sales should trigger a buyback." },
  { actor: "Buyer · Base Sepolia", title: "Make the purchase", text: "The buyer receives the listed DemoETH. The maker receives the payment." },
  { actor: "Reactive · Reactive Lasna", title: "Send the instruction", text: "For a sale that meets the maker’s rules, Reactive asks Unichain to replace the amount sold." },
  { actor: "FillHedge · Unichain Sepolia", title: "Attempt the buyback", text: "FillHedge uses the maker’s DemoUSD reserve for a separate purchase within the spending and time limits." },
  { actor: "Maker · Activity", title: "Check the result", text: "See how much was bought back, what it cost, and how much inventory still needs replacing." },
] as const;

export default function ArchitecturePage() {
  return (
    <>
      <SiteHeader current="architecture" />
      <main id="main" className="fh-interior fh-architecture" tabIndex={-1}>
        <header className="site-width fh-journey-intro">
          <h1>How it works</h1>
          <p>A maker sells inventory on Base. When the sale meets their rules, FillHedge tries to buy the same amount on Unichain within their spending limit.</p>
        </header>
        <section className="site-width fh-tool-body fh-workflow" aria-label="From listing to result">
          <ol className="fh-workflow-steps">
            {steps.map(({ actor, title, text }) => (
              <li key={title}>
                <p>{actor}</p>
                <h2>{title}</h2>
                <p>{text}</p>
              </li>
            ))}
          </ol>
          <p className="fh-workflow-note">If the buyback is skipped or refused, the Base sale stays settled. The maker keeps the payment and still has inventory to replace.</p>
          <div className="fh-architecture-links">
            <Link href="/maker" className="fh-link-primary">Create a listing <span aria-hidden="true">↗</span></Link>
            <Link href="/app" className="fh-link-secondary">Try the demo <span aria-hidden="true">↗</span></Link>
          </div>
        </section>
        <details className="fh-developer-notes" id="for-developers">
          <summary className="site-width">For developers</summary>
          <div className="site-width fh-developer-intro">
            <p>Trace the three contracts, from the Base sale event to the Unichain swap. The receipt service matches the fill ID and the Base transaction hash across the deployed contracts.</p>
            <Link href="/evidence" className="fh-link-secondary">Open evidence and benchmarks <span aria-hidden="true">↗</span></Link>
          </div>
          <ArchitectureStory deployment={getDeployment()} makerDeployment={getMakerDeployment()} />
        </details>
      </main>
    </>
  );
}
