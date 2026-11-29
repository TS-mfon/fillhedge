import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "../components/site-header";
import { ListingLookup } from "./listing-lookup";
import { listingHref } from "./listing-model";
import styles from "./marketplace.module.css";

export const metadata: Metadata = {
  title: "Marketplace | FillHedge",
  description: "Find a maker’s listing and buy DemoETH on Base Sepolia.",
};

const exampleMaker = "0x743754e394495A748E4cd408cEda33B390B31823";

export default function MarketplacePage() {
  return (
    <>
      <SiteHeader current="marketplace" />
      <main id="main" className="fh-interior" tabIndex={-1}>
        <div className={"site-width fh-tool-body " + styles.content}>
          <header className={styles.heading}>
            <h1>Marketplace</h1>
            <p>Buy DemoETH directly from a maker on Base Sepolia. Start with a listing link or a maker address.</p>
          </header>
          <div className="desk-grid">
            <section className="desk-panel quote-panel" aria-labelledby="lookup-listing-title">
              <div className="panel-heading">
                <h2 id="lookup-listing-title">Find a listing</h2>
                <p>Open a maker’s current inventory and price before connecting your wallet.</p>
              </div>
              <ListingLookup />
            </section>
            <section className="desk-panel proof-panel" aria-labelledby="example-listing-title">
              <div className="panel-heading">
                <h2 id="example-listing-title">View an example listing</h2>
                <p>Check the current price and availability of a FillHedge testnet maker’s DemoETH.</p>
              </div>
              <div className={styles.actions}>
                <Link href={listingHref(exampleMaker)} className="text-button">Open example listing <span aria-hidden="true">↗</span></Link>
                <Link href="/maker" className="text-button">Publish a listing <span aria-hidden="true">↗</span></Link>
              </div>
            </section>
          </div>
        </div>
      </main>
    </>
  );
}
