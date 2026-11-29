import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "../components/site-header";
import { getDeployment } from "../../lib/demo-deployment";
import { isChainAddress, readTransactionHash } from "../../lib/demo-model";
import { getMakerDeployment } from "../../lib/maker-deployment";
import { MakerDesk } from "./maker-desk";
import { listingHref } from "../marketplace/listing-model";
import styles from "./maker.module.css";

export const metadata: Metadata = {
  title: "Maker dashboard | FillHedge",
  description: "List DemoETH on Base Sepolia, set your buyback rules, and fund your Unichain Sepolia reserve.",
};

export default async function MakerPage({ searchParams }: { searchParams: Promise<{ maker?: string | string[]; tx?: string | string[] }> }) {
  const { maker, tx } = await searchParams;
  const legacy = getDeployment();
  const deployment = getMakerDeployment();
  const requestedMaker = isChainAddress(maker) ? maker : null;
  const invalidMaker = maker !== undefined && requestedMaker === null;
  const initialHash = readTransactionHash(tx);
  if (requestedMaker) redirect(listingHref(requestedMaker, initialHash));
  if (!invalidMaker && initialHash) redirect("/activity?tx=" + initialHash);

  return (
    <>
      <SiteHeader current="maker" />
      <main id="main" className="fh-interior" tabIndex={-1}>
        <div className="fh-tool-intro">
          <div className={`site-width ${styles.intro}`}>
            <h1>Maker dashboard</h1>
            <p>List DemoETH for buyers on Base Sepolia and set when FillHedge should try to buy it back on Unichain Sepolia.</p>
          </div>
        </div>
        <div className={`site-width fh-tool-body ${styles.desk}`}>
          {invalidMaker ? (
            <section className="desk-panel" aria-labelledby="maker-unavailable">
              <div className="panel-heading"><h2 id="maker-unavailable">Listing link is invalid</h2><p>Open a listing from the marketplace or return to your dashboard.</p></div>
              <div className={styles.actions}>
                <Link className="fh-link-secondary" href="/marketplace">Explore listings</Link>
                <Link className="fh-link-secondary" href="/maker">Open maker dashboard</Link>
              </div>
            </section>
          ) : legacy && deployment ? (
            <MakerDesk legacy={legacy} deployment={deployment} />
          ) : (
            <section className="desk-panel" aria-labelledby="maker-unavailable">
              <div className="panel-heading">
                <h2 id="maker-unavailable">Maker listing unavailable</h2>
                <p>Listing and reserve actions open when the maker contracts are available on testnet.</p>
              </div>
              <div className={styles.actions}><Link className="fh-link-secondary" href="/app">Try the demo</Link></div>
            </section>
          )}
        </div>
      </main>
    </>
  );
}
