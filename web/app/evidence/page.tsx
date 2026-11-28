import type { Metadata } from "next";
import { EvidenceLookup, EvidenceReports } from "../components/evidence-desk";
import { ParticleField } from "../components/particle-field";
import { SiteHeader } from "../components/site-header";
import { getDeployment } from "../../lib/demo-deployment";
import { readTransactionHash } from "../../lib/demo-model";
import { getMakerDeployment } from "../../lib/maker-deployment";

export const metadata: Metadata = {
  title: "Evidence | FillHedge",
  description: "Find on-chain receipts by Base transaction hash and read testnet hedge measurements.",
};

export default async function EvidencePage({ searchParams }: { searchParams: Promise<{ tx?: string | string[] }> }) {
  const { tx } = await searchParams;
  const initialHash = readTransactionHash(tx);

  return (
    <>
      <SiteHeader current="evidence" />
      <main id="main" className="fh-interior" tabIndex={-1}>
        <div className="fh-tool-intro">
          <ParticleField stage={2} />
          <div className="site-width fh-tool-intro-content">
            <div className="fh-tool-title">
              <h1>On-chain <span className="fh-outline">evidence.</span></h1>
              <p>Look up a Base sale and any hedge receipts, or inspect published testnet runs.</p>
            </div>
          </div>
        </div>
        <div className="site-width fh-tool-body fh-evidence-body">
          <EvidenceLookup initialHash={initialHash} invalidInitialHash={tx !== undefined && initialHash === null} enabled={Boolean(getDeployment() || getMakerDeployment())} />
          <EvidenceReports />
        </div>
      </main>
    </>
  );
}
