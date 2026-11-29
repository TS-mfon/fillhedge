import type { Metadata } from "next";
import Link from "next/link";
import { getAddress } from "viem";
import { SiteHeader } from "../../components/site-header";
import { getDeployment } from "../../../lib/demo-deployment";
import { isChainAddress, readTransactionHash } from "../../../lib/demo-model";
import { getMakerDeployment } from "../../../lib/maker-deployment";
import { ListingPurchase } from "../listing-purchase";
import styles from "../marketplace.module.css";

export const metadata: Metadata = {
  title: "Buy DemoETH | FillHedge",
  description: "Review a maker’s listing, purchase DemoETH, and view your Base Sepolia receipt.",
};

export default async function ListingPage({ params, searchParams }: {
  params: Promise<{ maker: string }>;
  searchParams: Promise<{ tx?: string | string[] }>;
}) {
  const [{ maker }, { tx }] = await Promise.all([params, searchParams]);
  const legacy = getDeployment();
  const deployment = getMakerDeployment();
  const initialHash = readTransactionHash(tx);

  return (
    <>
      <SiteHeader current="marketplace" />
      <main id="main" className="fh-interior" tabIndex={-1}>
        <div className={"site-width fh-tool-body " + styles.content}>
          <Link href="/marketplace" className="text-button">← Marketplace</Link>
          <header className={styles.heading}>
            <h1>Buy DemoETH</h1>
            <p>Choose an amount and review what you’ll pay. The maker sends the tokens to your wallet on Base Sepolia.</p>
          </header>
          {isChainAddress(maker) && legacy && deployment
            ? <ListingPurchase key={maker.toLowerCase()} maker={getAddress(maker.toLowerCase())} legacy={legacy} deployment={deployment}
                initialHash={initialHash} invalidInitialHash={tx !== undefined && initialHash === null} />
            : <section className="desk-panel" aria-labelledby="listing-unavailable-title">
                <div className="panel-heading">
                  <h2 id="listing-unavailable-title">Listing unavailable</h2>
                  <p>{isChainAddress(maker) ? "The testnet listing details are unavailable right now." : "This link needs a valid maker address."}</p>
                </div>
                <Link href="/marketplace" className="text-button">Find a listing</Link>
              </section>}
        </div>
      </main>
    </>
  );
}
