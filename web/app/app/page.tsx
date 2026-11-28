import type { Metadata } from "next";
import Link from "next/link";
import { FillHedgeDesk } from "../components/fillhedge-desk";
import { ParticleField } from "../components/particle-field";
import { SiteHeader } from "../components/site-header";
import { getDeployment } from "../../lib/demo-deployment";
import { readTransactionHash } from "../../lib/demo-model";

export const metadata: Metadata = {
  title: "Hedge desk | FillHedge",
  description: "Submit a Base Sepolia quote fill and follow its exact-output hedge across three chains.",
};

export default async function DeskPage({ searchParams }: { searchParams: Promise<{ tx?: string | string[] }> }) {
  const { tx } = await searchParams;
  const deployment = getDeployment();
  const initialHash = readTransactionHash(tx);

  return (
    <>
      <SiteHeader current="app" />
      <main id="main" className="fh-interior" tabIndex={-1}>
        <div className="fh-tool-intro">
          <ParticleField stage={0} />
          <div className="site-width fh-tool-intro-content">
            <span className={`environment${deployment ? " environment-live" : ""}`}>
              <span className="environment-dot" aria-hidden="true" />
              {deployment ? "Testnet contracts configured" : "Deployment pending"}
            </span>
            <div className="fh-tool-title">
              <h1>Hedge <span className="fh-outline">desk.</span></h1>
              <p>Fill a 1 DemoETH quote on Base Sepolia, then follow its buyback on Unichain.</p>
              <Link className="fh-link-secondary" href="/maker">Set your own hedge rules <span aria-hidden="true">↗</span></Link>
            </div>
          </div>
        </div>
        <div className="site-width fh-tool-body">
          <FillHedgeDesk deployment={deployment} initialHash={initialHash} invalidInitialHash={tx !== undefined && initialHash === null} />
        </div>
      </main>
    </>
  );
}
