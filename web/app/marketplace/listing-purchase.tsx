"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import type { Address, Hash } from "viem";
import type { Deployment } from "../../lib/demo-deployment";
import { displayUnits, ETH_DECIMALS, explorers, isMakerSelfTest, shortAddress, USD_DECIMALS } from "../../lib/demo-model";
import type { MakerDeployment } from "../../lib/maker-deployment";
import { buyMakerQuote, readMakerQuote } from "../../lib/maker-wallet";
import { baseChain, claimDemoUsd, injectedProvider, readWalletBalances, waitForSuccess, walletError } from "../../lib/wallet";
import { useBalance } from "../components/balances";
import { useReceiptLookup } from "../components/use-proof";
import { useWallet } from "../components/use-wallet";
import { getBuyerSale, isReviewCurrent, reviewPurchase, type PurchaseReview } from "./listing-model";
import styles from "./marketplace.module.css";

type Message = { text: string; failed?: boolean };
type ReviewedPurchase = PurchaseReview & { buyer: Address | null };

export function ListingPurchase({ maker, legacy, deployment, initialHash, invalidInitialHash }: {
  maker: Address;
  legacy: Deployment;
  deployment: MakerDeployment;
  initialHash: Hash | null;
  invalidInitialHash: boolean;
}) {
  const wallet = useWallet(true);
  const { account } = wallet;
  const selfTest = account?.toLowerCase() === maker.toLowerCase();
  const [quantity, setQuantity] = useState("");
  const [validation, setValidation] = useState("");
  const [review, setReview] = useState<ReviewedPurchase | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [acceptSelfTest, setAcceptSelfTest] = useState(false);
  const actionLock = useRef(false);
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const quantityInput = useRef<HTMLInputElement>(null);
  const validationId = useId();

  const lookup = useReceiptLookup(initialHash, true);
  const sale = getBuyerSale(lookup.proof, maker);
  const readListing = useMemo(() => () => readMakerQuote(maker, deployment.base.desk, legacy.base.demoEth), [maker, deployment, legacy]);
  const readFunds = useMemo(() => account ? () => readWalletBalances(account, legacy.base) : null, [account, legacy]);
  const listing = useBalance(readListing, refresh, sale?.hash ?? null, true);
  const funds = useBalance(readFunds, refresh, sale?.hash ?? null, true);
  const current = listing?.status === "ready" ? listing.values : null;
  const balance = funds?.status === "ready" ? funds.values : null;

  useEffect(() => {
    if (review) reviewTitle.current?.focus();
  }, [review]);

  function refreshBalances() {
    setRefresh((value) => value + 1);
  }

  async function run(action: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch (error) {
      setMessage({ text: walletError(error), failed: true });
    } finally {
      refreshBalances();
      actionLock.current = false;
      setBusy(false);
    }
  }

  function showReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || busy) return;
    const result = reviewPurchase(quantity, current);
    if ("error" in result) {
      setValidation(result.error);
      return;
    }
    setValidation("");
    setAcceptSelfTest(false);
    setReview({ ...result.review, buyer: account });
  }

  function editAmount() {
    setReview(null);
    quantityInput.current?.focus();
  }

  function claimPaymentTokens() {
    void run(async () => {
      const provider = injectedProvider();
      if (!provider || !account) throw new Error("Connect your wallet to claim DemoUSD.");
      setMessage({ text: "Confirm the DemoUSD claim in your wallet." });
      await claimDemoUsd(provider, account, legacy.base.desk, () => {
        setMessage({ text: "Waiting for Base Sepolia to confirm your claim." });
      });
      setMessage({ text: "Base Sepolia confirmed your DemoUSD claim." });
    });
  }

  function confirmPurchase() {
    if (!review || !account || !balance || wallet.chainId !== baseChain.id || balance.gas === 0n || balance.usd < review.payment || (selfTest && !acceptSelfTest)) return;
    void run(async () => {
      const provider = injectedProvider();
      if (!provider) throw new Error("Connect your wallet again.");
      if (review.buyer && review.buyer.toLowerCase() !== account.toLowerCase()) {
        setReview(null);
        throw new Error("Your wallet account changed. Review the purchase again.");
      }
      setMessage({ text: "Checking the maker’s current price and inventory." });
      const latest = await readListing();
      if (!isReviewCurrent(review, latest)) {
        setReview(null);
        throw new Error("This listing changed. Check the latest price and available amount, then review your purchase again.");
      }

      const hash = await buyMakerQuote(provider, account, deployment.base.desk, legacy.base.demoUsd,
        maker, review.quote, review.amount, (text) => setMessage({ text }));
      lookup.track(hash);
      setReview(null);
      setMessage({ text: "Waiting for Base Sepolia to confirm your purchase." });
      await waitForSuccess(hash, "This purchase didn’t go through. Refresh the listing and check its current terms.");
      setMessage({ text: "Your purchase was confirmed on Base Sepolia." });
    });
  }

  function purchaseActions() {
    if (!account) return <button className="secondary-button" type="button" disabled={busy} onClick={() => void run(wallet.connect)}>Connect wallet</button>;
    if (wallet.chainId !== baseChain.id) {
      return <button className="secondary-button" type="button" disabled={busy} onClick={() => void run(() => wallet.switchNetwork(baseChain))}>Switch to Base Sepolia</button>;
    }
    if (funds?.status === "error") return <button className="secondary-button" type="button" disabled={busy} onClick={refreshBalances}>Retry wallet balance</button>;
    if (!balance) return <p className="action-hint" role="status">Checking your Base Sepolia balance…</p>;
    if (balance.gas === 0n) return <p className="action-hint">Add Base Sepolia test ETH to your wallet to pay the network fee.</p>;

    return (
      <>
        {review && balance.usd >= review.payment ? <button className="primary-button" type="button"
          disabled={busy || (selfTest && !acceptSelfTest)} onClick={confirmPurchase}>{selfTest ? "Confirm self-test" : "Confirm purchase"}</button> : null}
        {review && balance.usd < review.payment ? <p className="action-hint">Your wallet needs more DemoUSD for this amount.</p> : null}
        {!balance.claimed ? <button className="secondary-button" type="button" disabled={busy} onClick={claimPaymentTokens}>Claim 5,000 DemoUSD</button> : null}
      </>
    );
  }

  return (
    <>
      <div className="desk-grid">
        <section className="desk-panel quote-panel" aria-labelledby="listing-terms-title">
          <div className="panel-heading">
            <h2 id="listing-terms-title">Listing details</h2>
            <p>Base Sepolia · Maker <a href={explorers.base + "/address/" + maker} title={maker} target="_blank" rel="noreferrer">{shortAddress(maker)}</a></p>
          </div>
          {current ? (
            <>
              <dl className={styles.amounts}>
                <div><dt>Available</dt><dd>{displayUnits(current.buyable, ETH_DECIMALS)} DemoETH</dd></div>
                {current.quote.revision !== 0n ? <div><dt>Price per DemoETH</dt><dd>{displayUnits(current.quote.askPrice, USD_DECIMALS)} DemoUSD</dd></div> : null}
              </dl>
              {current.buyable > 0n ? <p className="action-hint">Maker’s automatic buyback is {current.quote.hedgeEnabled ? "on" : "off"}.</p> : null}
              {current.buyable > 0n ? (
                <form className={styles.form} onSubmit={showReview} noValidate>
                  <label className={styles.field}>
                    <span>Amount to buy <small>DemoETH</small></span>
                    <input ref={quantityInput} value={quantity} placeholder="0.5" inputMode="decimal" autoComplete="off" maxLength={100} disabled={busy}
                      aria-invalid={Boolean(validation)} aria-describedby={validation ? validationId : undefined}
                      onChange={(event) => { setQuantity(event.target.value); setValidation(""); setReview(null); }} />
                  </label>
                  {validation ? <p id={validationId} className="action-feedback error" role="alert">{validation}</p> : null}
                  <button className={review ? "secondary-button" : "primary-button"} type="submit" disabled={busy}>Review {selfTest ? "self-test" : "purchase"}</button>
                </form>
              ) : <p className="action-hint">This maker has no DemoETH available to buy right now.</p>}
            </>
          ) : listing?.status === "error" ? <p className="action-feedback error" role="status">We couldn’t read this listing. Try refreshing it.</p>
            : <p className="action-hint" role="status">Checking the maker’s price and inventory…</p>}
          <button className="text-button" type="button" disabled={busy} onClick={refreshBalances}>Refresh listing</button>
        </section>

        <section className="desk-panel proof-panel" aria-labelledby="purchase-review-title">
          <div className="panel-heading">
            <h2 id="purchase-review-title" ref={reviewTitle} tabIndex={-1}>Review purchase</h2>
            <p>Your purchase settles on Base Sepolia. Any buyback belongs to the maker and runs separately.</p>
          </div>
          {account ? <p className="wallet-state">Wallet <strong title={account}>{shortAddress(account)}</strong>{balance ? <span>{displayUnits(balance.usd, USD_DECIMALS)} DemoUSD available</span> : null}</p> : null}
          {review ? (
            <>
              <dl className={styles.amounts}>
                <div><dt>Buyer receives</dt><dd>{displayUnits(review.amount, ETH_DECIMALS)} DemoETH</dd></div>
                <div><dt>Buyer pays</dt><dd>{displayUnits(review.payment, USD_DECIMALS)} DemoUSD</dd></div>
                <div><dt>Listing revision</dt><dd>{String(review.quote.revision)}</dd></div>
              </dl>
              <p className="action-hint">Your wallet may ask you to approve DemoUSD before confirming the purchase.</p>
              <button className="text-button" type="button" disabled={busy} onClick={editAmount}>Edit amount</button>
            </>
          ) : <p className="action-hint">Choose an amount to see the total and confirm.</p>}
          {selfTest && review ? (
            <label className={styles.check}>
              <input type="checkbox" checked={acceptSelfTest} disabled={busy} onChange={(event) => setAcceptSelfTest(event.target.checked)} />
              <span>Run an optional self-test. Both sides of the sale use your wallet, and a buyback may spend your Unichain reserve.</span>
            </label>
          ) : null}
          <div className={styles.actions}>{purchaseActions()}</div>
          {message ? <p className={"action-feedback" + (message.failed ? " error" : "")} role={message.failed ? "alert" : "status"}>{message.text}</p> : null}
        </section>
      </div>
      <BuyerReceipt sale={sale} hash={lookup.hash} error={lookup.error} mismatched={Boolean(lookup.proof?.origin && !sale)}
        invalid={invalidInitialHash && !lookup.hash} reload={lookup.reload} />
    </>
  );
}

function BuyerReceipt({ sale, hash, error, mismatched, invalid, reload }: {
  sale: ReturnType<typeof getBuyerSale>;
  hash: Hash | null;
  error: string | null;
  mismatched: boolean;
  invalid: boolean;
  reload: () => void;
}) {
  if (!hash && !invalid) return null;
  const selfTest = isMakerSelfTest(sale);
  return (
    <section className={"desk-panel " + styles.receipt} aria-labelledby="purchase-receipt-title">
      <div className="panel-heading">
        <h2 id="purchase-receipt-title">Base purchase receipt</h2>
        <p>This receipt records the buyer’s purchase on Base Sepolia.</p>
      </div>
      {sale ? (
        <>
          <p role="status">{selfTest ? "Self-test confirmed. Both sides of the sale used the same wallet."
            : displayUnits(sale.amountOut, ETH_DECIMALS) + " DemoETH purchased for " + displayUnits(sale.saleProceeds, USD_DECIMALS) + " DemoUSD."}</p>
          <div className={styles.actions}>
            <a href={explorers.base + "/tx/" + sale.hash} className="text-button" target="_blank" rel="noreferrer">View Base transaction ↗</a>
            <Link href={"/activity?tx=" + sale.hash} className="text-button">View sale and buyback status ↗</Link>
          </div>
        </>
      ) : <p className="action-hint" role="status">{invalid ? "The receipt link needs a valid transaction ID."
        : mismatched ? "This transaction does not belong to this maker’s listing."
        : error || "Waiting to find the purchase receipt on Base Sepolia."}</p>}
      {!sale && !mismatched && hash ? <button className="text-button" type="button" onClick={reload}>Refresh receipt</button> : null}
    </section>
  );
}
