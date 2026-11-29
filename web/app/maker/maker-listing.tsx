import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { formatUnits } from "viem";
import { displayUnits, ETH_DECIMALS, USD_DECIMALS } from "../../lib/demo-model";
import {
  makerFillAmounts, parseMakerDraft, type MakerDraft, type MakerQuote, type MakerQuoteInput,
} from "../../lib/maker-rules";
import styles from "./maker.module.css";

const ruleFields = [
  { key: "inventory", label: "Quantity to list", units: "DemoETH", description: "How much you’re offering from your Base Sepolia wallet." },
  { key: "askPrice", label: "Sale price", units: "DemoUSD per DemoETH", description: "What buyers pay you for one DemoETH." },
  { key: "minimumFill", label: "Minimum purchase for a buyback", units: "DemoETH", description: "Smaller purchases still go through on Base without a buyback." },
  { key: "maxBuybackPrice", label: "Maximum buyback price", units: "DemoUSD per DemoETH", description: "The most your reserve can spend per DemoETH bought back." },
  { key: "windowSeconds", label: "Buyback deadline", units: "seconds after a sale", description: "How long a buyback can run after the sale. Enter 1 to 3,600 seconds." },
] as const;

function initialDraft(quote: MakerQuote): MakerDraft {
  if (quote.revision === 0n) {
    return { inventory: "2", askPrice: "2050", minimumFill: "1", maxBuybackPrice: "2030", windowSeconds: "10", hedgeEnabled: true };
  }
  return {
    inventory: quote.inventory ? formatUnits(quote.inventory, ETH_DECIMALS) : "",
    askPrice: formatUnits(quote.askPrice, USD_DECIMALS),
    minimumFill: formatUnits(quote.minimumFill, ETH_DECIMALS),
    maxBuybackPrice: formatUnits(quote.maxBuybackPrice, USD_DECIMALS),
    windowSeconds: String(quote.windowSeconds),
    hedgeEnabled: quote.hedgeEnabled,
  };
}

function ListingRules({ rules }: { rules: MakerQuoteInput }) {
  return (
    <dl className={styles.metrics}>
      <div><dt>Sale price</dt><dd>{displayUnits(rules.askPrice, USD_DECIMALS)} DemoUSD per DemoETH</dd></div>
      <div><dt>Automatic buybacks</dt><dd>{rules.hedgeEnabled ? "On" : "Off"}</dd></div>
      <div><dt>Minimum purchase for a buyback</dt><dd>{displayUnits(rules.minimumFill, ETH_DECIMALS)} DemoETH</dd></div>
      <div><dt>Maximum buyback price</dt><dd>{displayUnits(rules.maxBuybackPrice, USD_DECIMALS)} DemoUSD per DemoETH</dd></div>
      <div><dt>Buyback deadline</dt><dd>{String(rules.windowSeconds)} seconds after the sale</dd></div>
    </dl>
  );
}

function ReserveReadiness({ quote, buyable, reserve }: { quote: MakerQuote; buyable: bigint; reserve?: bigint }) {
  if (!quote.hedgeEnabled || buyable === 0n) return null;
  if (buyable < quote.minimumFill) {
    return <p className={styles.detail}>The amount available to buy is below the minimum for a buyback.</p>;
  }
  if (reserve === undefined) return <p className={styles.detail}>Check your Unichain reserve to see how much it can cover.</p>;
  const cap = makerFillAmounts(quote, buyable)?.cap;
  if (cap === undefined) return null;
  return (
    <p className={styles.detail}>
      {reserve >= cap
        ? "Your reserve covers the spending limit for a single purchase of all available inventory."
        : `Your reserve is below the ${displayUnits(cap, USD_DECIMALS)} DemoUSD limit for a purchase of all available inventory. Smaller purchases may use less.`}
    </p>
  );
}

export function ListingStatus({ quote, buyable, reserve, href, gate, busy, copyMessage, onCopy, onEdit, onClose }: {
  quote: MakerQuote;
  buyable: bigint;
  reserve?: bigint;
  href: string;
  gate: ReactNode;
  busy: boolean;
  copyMessage?: string;
  onCopy: () => void;
  onEdit: () => void;
  onClose: () => void;
}) {
  const status = buyable > 0n ? "Open for buyers" : "Inventory or approval needed";
  return (
    <section className="desk-panel quote-panel" aria-labelledby="maker-listing-title">
      <div className="panel-heading">
        <h2 id="maker-listing-title" tabIndex={-1}>Your listing</h2>
        <p>DemoETH on Base Sepolia · {status} · Revision {String(quote.revision)}</p>
      </div>
      <dl className={styles.metrics}>
        <div><dt>Remaining listed</dt><dd>{displayUnits(quote.inventory, ETH_DECIMALS)} DemoETH</dd></div>
        <div><dt>Available to buy now</dt><dd>{displayUnits(buyable, ETH_DECIMALS)} DemoETH</dd></div>
      </dl>
      {buyable < quote.inventory ? <p className={styles.detail}>Your Base wallet balance or existing permission limits how much a buyer can purchase.</p> : null}
      <ListingRules rules={quote} />
      <ReserveReadiness quote={quote} buyable={buyable} reserve={reserve} />
      <div className={styles.actions}>
        <button className="secondary-button" type="button" disabled={busy} onClick={onEdit}>Edit listing</button>
        <Link className="fh-link-secondary" href={href}>View listing</Link>
        {buyable > 0n ? <button className="text-button" type="button" disabled={busy} onClick={onCopy}>Copy listing link</button> : null}
      </div>
      {buyable > 0n ? <p className={styles.detail}>Share the listing with a buyer so they can purchase from their wallet.</p> : null}
      {copyMessage ? <p className={styles.detail} role="status">{copyMessage}</p> : null}
      <details className={styles.disclosure}>
        <summary>Close listing</summary>
        <p>Closing stops new purchases. Buybacks already requested can still complete. You can publish another listing when you’re ready.</p>
        {gate ?? <button className="secondary-button" type="button" disabled={busy} onClick={onClose}>Confirm close listing</button>}
      </details>
      {buyable > 0n ? (
        <details className={styles.disclosure}>
          <summary>Testing options</summary>
          <p>A same-wallet test uses your wallet for both roles and can spend DemoUSD from your reserve.</p>
          <Link className="fh-link-secondary" href={href}>Open same-wallet test</Link>
        </details>
      ) : null}
    </section>
  );
}

type ListingSnapshot = Pick<MakerQuote, "inventory" | "revision">;
type ListingReview = { rules: MakerQuoteInput; expected: ListingSnapshot };

export function ListingEditor({ quote, available, busy, gate, onPublish, onCloseEditor }: {
  quote: MakerQuote;
  available: bigint | undefined;
  busy: boolean;
  gate: ReactNode;
  onPublish: (rules: MakerQuoteInput, expected: ListingSnapshot) => void;
  onCloseEditor?: () => void;
}) {
  const [draft, setDraft] = useState(() => initialDraft(quote));
  const [inventoryEdited, setInventoryEdited] = useState(false);
  const [review, setReview] = useState<ListingReview | null>(null);
  const [error, setError] = useState("");
  const errorId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const inventory = inventoryEdited ? draft.inventory : initialDraft(quote).inventory;

  useEffect(() => {
    if (review) heading.current?.focus();
  }, [review]);

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || available === undefined) return;
    const parsed = parseMakerDraft({ ...draft, inventory });
    if ("error" in parsed) { setError(parsed.error); return; }
    if (parsed.value.inventory > available) { setError("Your Base Sepolia wallet needs more DemoETH for that quantity."); return; }
    setError("");
    setReview({ rules: parsed.value, expected: { inventory: quote.inventory, revision: quote.revision } });
  }

  function publish(reviewed: ListingReview) {
    if (busy || gate || available === undefined) return;
    if (quote.inventory !== reviewed.expected.inventory || quote.revision !== reviewed.expected.revision) {
      setError("The listing changed. Go back and review the current inventory before publishing.");
      return;
    }
    if (reviewed.rules.inventory > available) { setError("Your DemoETH balance changed. Go back and review the quantity."); return; }
    setError("");
    onPublish(reviewed.rules, reviewed.expected);
  }

  const title = review ? "Review listing" : quote.inventory > 0n ? "Edit listing" : "Create listing";
  return (
    <section className="desk-panel quote-panel" id="listing-editor" aria-labelledby="maker-quote-title">
      <div className="panel-heading">
        <h2 id="maker-quote-title" tabIndex={-1} ref={heading}>{title}</h2>
        <p>{review ? "Check the sale and buyback terms before confirming in your wallet." : "Set the terms buyers see and when FillHedge should try to replace what you sell."}</p>
      </div>
      {review ? (
        <div className={styles.form}>
          <p>{displayUnits(review.rules.inventory, ETH_DECIMALS)} DemoETH will be listed on Base Sepolia.</p>
          <ListingRules rules={review.rules} />
          <p className={styles.detail}>Your wallet may ask you to let the listing spend the DemoETH you’re offering. Then confirm publication. The terms apply to future sales once your listing confirms.</p>
          {error ? <p className="action-feedback error" role="alert">{error}</p> : null}
          {gate}
          <div className={styles.actions}>
            {!gate ? <button className="primary-button" type="button" disabled={busy} onClick={() => publish(review)}>{quote.inventory > 0n ? "Confirm listing changes" : "Confirm and publish listing"}</button> : null}
            <button className="text-button" type="button" disabled={busy} onClick={() => { setReview(null); setError(""); heading.current?.focus(); }}>Back to edit terms</button>
          </div>
        </div>
      ) : (
        <form className={styles.form} onSubmit={prepare} noValidate aria-describedby={error ? errorId : undefined}>
          <fieldset disabled={busy} className={styles.fields}>
            {ruleFields.map(({ key, label, units, description }) => (
              <label className={styles.field} key={key}>
                <span>{label} <small>{units}</small></span>
                <input value={key === "inventory" ? inventory : draft[key]} inputMode={key === "windowSeconds" ? "numeric" : "decimal"} autoComplete="off" maxLength={100} required
                  aria-describedby={errorId + "-" + key}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (key === "inventory") setInventoryEdited(true);
                    setDraft((current) => ({ ...current, [key]: value }));
                    setError("");
                  }} />
                <small id={errorId + "-" + key}>{description}</small>
              </label>
            ))}
            <label className={styles.switch}>
              <input type="checkbox" checked={draft.hedgeEnabled} onChange={(event) => { const hedgeEnabled = event.target.checked; setDraft((current) => ({ ...current, hedgeEnabled })); }} />
              <span>Turn on automatic buybacks for qualifying sales.</span>
            </label>
          </fieldset>
          {error ? <p id={errorId} className="action-feedback error" role="alert">{error}</p> : null}
          <div className={styles.actions}>
            <button className="primary-button" type="submit" disabled={busy || available === undefined}>Review listing</button>
            {onCloseEditor ? <button className="text-button" type="button" disabled={busy} onClick={onCloseEditor}>Cancel editing</button> : null}
          </div>
        </form>
      )}
    </section>
  );
}
