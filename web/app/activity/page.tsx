import type { Metadata } from "next";
import Link from "next/link";
import { getDeployment } from "../../lib/demo-deployment";
import { readTransactionHash } from "../../lib/demo-model";
import { getMakerDeployment } from "../../lib/maker-deployment";
import { EvidenceLookup } from "../components/evidence-desk";
import { SiteHeader } from "../components/site-header";

export const metadata: Metadata = {
  title: "Activity | FillHedge",
  description: "Follow a Base sale and see whether the maker’s inventory was bought back on Unichain.",
};

const examples = [
  { title: "Inventory restored", description: "The buyback replaced all the DemoETH sold.", hash: "0x102584f6d53e5e5805f2805a93e5384fd8e88cd356690994f3ba7ad46feb64fb" },
  { title: "Buyback refused", description: "The sale settled and the buyback spent zero.", hash: "0xe5cd62adcb834e74d45417a735ed58e7bb25e3b36bb2abdd5a16a58250baaba2" },
  { title: "Sale below the maker’s minimum", description: "The buyer received DemoETH. The sale did not trigger a buyback.", hash: "0x58864f75e597da26c316fa8606106d672055d86654f2b1752d4112831fe7afe0" },
] as const;

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ tx?: string | string[] }> }) {
  const { tx } = await searchParams;
  const initialHash = readTransactionHash(tx);
  const enabled = Boolean(getDeployment() || getMakerDeployment());

  return (
    <>
      <SiteHeader current="activity" />
      <main id="main" className="fh-interior" tabIndex={-1}>
        <header className="site-width fh-journey-intro">
          <h1>Check a past sale</h1>
          <p>Paste a receipt link or Base transaction hash to see whether the sale settled and what happened to the buyback.</p>
        </header>
        <div className="site-width fh-tool-body fh-activity-grid">
          <EvidenceLookup key={initialHash ?? (tx === undefined ? "new" : "invalid")} initialHash={initialHash} invalidInitialHash={tx !== undefined && !initialHash} enabled={enabled} sharePath="/activity" />
          <aside className="desk-panel fh-verified-examples" aria-labelledby="example-sales">
            <div className="panel-heading">
              <h2 id="example-sales">Example sales</h2>
              <p>See how three testnet sales ended.</p>
            </div>
            <ul>
              {examples.map(({ title, description, hash }) => (
                <li key={hash}>
                  <Link href={`/activity?tx=${hash}`}>{title}</Link>
                  <p>{description}</p>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </main>
    </>
  );
}
