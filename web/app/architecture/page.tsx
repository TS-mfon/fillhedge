import type { Metadata } from "next";
import Link from "next/link";
import { ArchitectureStory } from "../components/architecture-story";
import { SiteHeader } from "../components/site-header";
import { getDeployment } from "../../lib/demo-deployment";

export const metadata: Metadata = {
  title: "Architecture | FillHedge",
  description: "Follow a Base Sepolia fill through Reactive Lasna to an exact-output swap on Unichain Sepolia.",
};

export default function ArchitecturePage() {
  return (
    <>
      <SiteHeader current="architecture" />
      <main id="main" className="fh-interior fh-architecture" tabIndex={-1}>
        <ArchitectureStory deployment={getDeployment()} />
        <section className="site-width fh-architecture-notes" aria-labelledby="architecture-notes-title">
          <h2 id="architecture-notes-title">Three receipts.<br /><span className="fh-outline">One fill.</span></h2>
          <div>
            <p>The vault spends its prefunded DemoUSD reserve on Unichain. Uniswap v3 delivers the purchased DemoETH directly to the market maker there.</p>
            <p>A cap refusal, expiry, or insufficient hedge reserve leaves the Base sale settled. The Unichain result records zero bought and zero spent for those outcomes, so the remaining exposure is visible.</p>
            <div className="fh-architecture-links">
              <Link href="/app" className="fh-link-primary">Run a hedge <span aria-hidden="true">↗</span></Link>
              <Link href="/evidence" className="fh-link-secondary">Find a receipt <span aria-hidden="true">↗</span></Link>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}
