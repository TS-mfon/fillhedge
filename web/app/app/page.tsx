import type { Metadata } from "next";
import Link from "next/link";
import { FillHedgeDesk } from "../components/fillhedge-desk";
import { ParticleField } from "../components/particle-field";
import { SiteHeader } from "../components/site-header";
import { getDeployment } from "../../lib/demo-deployment";
import { readTransactionHash } from "../../lib/demo-model";

export const metadata: Metadata = {
  title: "Try the demo | FillHedge",
  description: "Try a test sale on Base and see how FillHedge attempts to buy back the same amount on Unichain.",
};

export default async function DeskPage({ searchParams }: { searchParams: Promise<{ tx?: string | string[] }> }) {
  const { tx } = await searchParams;
  const deployment = getDeployment();
  const initialHash = readTransactionHash(tx);

  return (
    <>
      <SiteHeader current="app" />
      <main id="main" className="fh-interior" tabIndex={-1}>
        <div className="fh-tool-intro fh-demo-intro">
          <ParticleField stage={0} />
          <div className="site-width fh-tool-intro-content">
            <span className={`environment${deployment ? " environment-live" : ""}`}>
              <span className="environment-dot" aria-hidden="true" />
              {deployment ? "Testnet demo" : "Demo opening soon"}
            </span>
            <div className="fh-tool-title">
              <h1>AUTO-HEDGE <span className="fh-outline">YOUR SALES.</span></h1>
              <p>Sell inventory on Base. When a sale meets your rule, FillHedge tries to buy back the same amount on Unichain within your spending limit.</p>
            </div>
            <Link className="fh-link-secondary fh-demo-maker" href="/maker">Want to test custom prices and limits? Switch to Maker Mode <span aria-hidden="true">→</span></Link>
          </div>
        </div>
        <div className="site-width fh-tool-body">
          <FillHedgeDesk deployment={deployment} initialHash={initialHash} invalidInitialHash={tx !== undefined && initialHash === null} />
        </div>
      </main>
    </>
  );
}
