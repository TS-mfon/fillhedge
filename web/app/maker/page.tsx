import type { Metadata } from "next";
import Link from "next/link";
import { ParticleField } from "../components/particle-field";
import { SiteHeader } from "../components/site-header";
import { getDeployment } from "../../lib/demo-deployment";
import { isChainAddress, readTransactionHash } from "../../lib/demo-model";
import { getMakerDeployment } from "../../lib/maker-deployment";
import { MakerDesk } from "./maker-desk";
import styles from "./maker.module.css";

export const metadata: Metadata = {
  title: "Maker desk | FillHedge",
  description: "Publish a Base Sepolia quote, set its buyback rules, and fund your Unichain Sepolia reserve.",
};

export default async function MakerPage({ searchParams }: { searchParams: Promise<{ maker?: string | string[]; tx?: string | string[] }> }) {
  const { maker, tx } = await searchParams;
  const legacy = getDeployment();
  const deployment = getMakerDeployment();
  const requestedMaker = isChainAddress(maker) ? maker : null;
  const invalidMaker = maker !== undefined && requestedMaker === null;
  const initialHash = readTransactionHash(tx);

  return (
    <>
      <SiteHeader current="maker" />
      <main id="main" className="fh-interior" tabIndex={-1}>
        <div className="fh-tool-intro">
          <ParticleField stage={0} />
          <div className="site-width fh-tool-intro-content">
            <div className="fh-tool-title">
              <h1>{requestedMaker ? "Buy " : "Maker "}<span className="fh-outline">{requestedMaker ? "DemoETH." : "desk."}</span></h1>
              <p>{requestedMaker ? "Fill a maker’s quote on Base Sepolia and follow any requested buyback." : "Set your Base quote and the rules for its Unichain buyback."}</p>
            </div>
          </div>
        </div>
        <div className={`site-width fh-tool-body ${styles.desk}`}>
          {invalidMaker ? (
            <section className="desk-panel" aria-labelledby="maker-unavailable">
              <div className="panel-heading"><h2 id="maker-unavailable">Invalid maker address</h2><p>Open a valid maker link or return to your desk.</p></div>
              <Link className="fh-link-secondary" href="/maker">Open maker desk</Link>
            </section>
          ) : legacy && deployment ? (
            <MakerDesk key={requestedMaker ?? "own-desk"} legacy={legacy} deployment={deployment} requestedMaker={requestedMaker} initialHash={initialHash} />
          ) : (
            <section className="desk-panel" aria-labelledby="maker-unavailable">
              <div className="panel-heading">
                <h2 id="maker-unavailable">Maker deployment pending</h2>
                <p>Quote publishing and reserve actions open when the maker contracts are available on testnet.</p>
              </div>
              <Link className="fh-link-secondary" href="/app">Open preset demo</Link>
            </section>
          )}
        </div>
      </main>
    </>
  );
}
