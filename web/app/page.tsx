import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isHash } from "viem";
import { getRefillDeployment, readRefillAddress, type RefillDeployment, type RefillProof } from "../lib/refill-model";
import smoke from "../public/evidence/refill-smoke.json";
import { RefillDesk } from "./refill/refill-desk";
import { paymentReference } from "./refill/refill-presentation";
import styles from "./refill/refill.module.css";

export const metadata: Metadata = {
  title: "Wallet Refill | FillHedge",
  description: "Set a minimum balance. After a DemoUSD payment, refill your spending wallet from the reserve you set aside.",
};

type HomeParams = { tx?: string | string[]; payment?: string | string[]; log?: string | string[]; mode?: string | string[] };

function pastPayment(deployment: RefillDeployment | null): RefillProof | null {
  if (!deployment || smoke.base.vault !== deployment.base.vault || smoke.lasna.reactor !== deployment.lasna.reactor) return null;
  const { origin, request, result } = smoke.sponsor;
  const wallet = readRefillAddress(origin.wallet);
  const recipient = readRefillAddress(origin.recipient);
  if (wallet !== deployment.demo.wallet || recipient !== deployment.demo.recipient || result.outcome !== 1) return null;
  if (!isHash(origin.hash) || !isHash(request.hash) || !isHash(result.hash)) return null;
  return { origin: { ...origin, hash: origin.hash, wallet, recipient }, request: { ...request, hash: request.hash }, result: { ...result, hash: result.hash, outcome: 1 } };
}

export default async function Home({ searchParams }: { searchParams: Promise<HomeParams> }) {
  const { tx, payment, log, mode } = await searchParams;
  if (tx !== undefined) {
    const query = new URLSearchParams();
    for (const value of Array.isArray(tx) ? tx : [tx]) query.append("tx", value);
    redirect(`/app?${query}`);
  }

  const deployment = getRefillDeployment();
  const initial = paymentReference(payment, log);
  return (
    <div className={styles.shell}>
      <a className="skip-link" href="#refill-main">Skip to content</a>
      <header className={styles.header}>
        <div className={styles.wrap}>
          <a href="/" className={styles.brand}>FillHedge<span>.</span></a>
          <nav aria-label="Wallet Refill"><a href="#how-it-works">How it works</a><span>Base Sepolia testnet</span></nav>
        </div>
      </header>
      <main id="refill-main" className={styles.wrap}>
        <div className={styles.hero}>
          <h1>Keep your spending wallet topped up.</h1>
          <p>Set a minimum balance. After a DemoUSD payment, FillHedge checks your balance and tops it up from your reserve if you’re below that minimum.</p>
        </div>
        <RefillDesk
          deployment={deployment}
          initialReference={initial}
          invalidInitial={payment !== undefined && !initial}
          initialWalletMode={mode === "wallet"}
          previousPayment={pastPayment(deployment)}
        />
        <section id="how-it-works" className={styles.explain} aria-labelledby="refill-how-title">
          <h2 id="refill-how-title">How it works</h2>
          <ol>
            <li><h3>Set money aside</h3><p>Choose the lowest balance you’re comfortable with, your refill target, and how much to keep in reserve.</p></li>
            <li><h3>Pay as usual</h3><p>Send DemoUSD from your wallet on Base Sepolia. Reactive Lasna sees the payment and asks Base to check the balance.</p></li>
            <li><h3>Refill when needed</h3><p>If you’re below your minimum, Base moves enough from your reserve to reach your target. If the reserve can’t cover it in full, it spends zero.</p></li>
          </ol>
        </section>
      </main>
      <footer className={styles.footer}>
        <div className={styles.wrap}>
          <span>Wallet Refill uses test funds on Base Sepolia.</span>
          <nav aria-label="More about FillHedge">
            <a href="/evidence/wallet-refill-demo.webm">Watch the recorded demo</a>
            <a href="https://github.com/TS-mfon/fillhedge" target="_blank" rel="noreferrer">Source and contracts</a>
            <a href="/inventory">Inventory buyback archive</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
