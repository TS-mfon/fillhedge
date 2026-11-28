"use client";

import Link from "next/link";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { formatUnits, type Address } from "viem";
import { displayUnits, ETH_DECIMALS, explorers, shortAddress, USD_DECIMALS } from "../../lib/demo-model";
import { makerFillAmounts, MAX_UINT256, parseMakerDraft, parseTokenAmount, type MakerDraft, type MakerQuote, type MakerQuoteInput } from "../../lib/maker-rules";
import { DEMO_RESERVE_CLAIM, type readMakerDemoEthClaim, type readMakerReserve } from "../../lib/maker-wallet";
import styles from "./maker.module.css";

const ruleFields = [
  { key: "inventory", label: "Inventory to list", units: "DemoETH" },
  { key: "askPrice", label: "Ask price", units: "DemoUSD per DemoETH" },
  { key: "minimumFill", label: "Minimum hedge size", units: "DemoETH" },
  { key: "maxBuybackPrice", label: "Max buyback price", units: "DemoUSD per DemoETH" },
  { key: "windowSeconds", label: "Hedge window", units: "seconds" },
] as const;

type BaseFaucet = Awaited<ReturnType<typeof readMakerDemoEthClaim>>;
type Reserve = Awaited<ReturnType<typeof readMakerReserve>>;

function initialDraft(quote: MakerQuote): MakerDraft {
  if (quote.revision === 0n) return { inventory: "2", askPrice: "2050", minimumFill: "1", maxBuybackPrice: "2030", windowSeconds: "10", hedgeEnabled: true };
  return {
    inventory: quote.inventory ? formatUnits(quote.inventory, ETH_DECIMALS) : "",
    askPrice: quote.askPrice ? formatUnits(quote.askPrice, USD_DECIMALS) : "",
    minimumFill: quote.minimumFill ? formatUnits(quote.minimumFill, ETH_DECIMALS) : "",
    maxBuybackPrice: quote.maxBuybackPrice ? formatUnits(quote.maxBuybackPrice, USD_DECIMALS) : "",
    windowSeconds: quote.windowSeconds ? String(quote.windowSeconds) : "10",
    hedgeEnabled: quote.hedgeEnabled,
  };
}

export function QuoteEditor({ quote, available, busy, gate, faucet, onClaim, onPublish, onCancel }: {
  quote: MakerQuote;
  available: bigint | undefined;
  busy: boolean;
  gate: ReactNode;
  faucet: BaseFaucet | undefined;
  onClaim: () => void;
  onPublish: (rules: MakerQuoteInput) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(() => initialDraft(quote));
  const [inventoryEdited, setInventoryEdited] = useState(false);
  const inventory = inventoryEdited ? draft.inventory : initialDraft(quote).inventory;
  const [error, setError] = useState("");
  const errorId = useId();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || gate || available === undefined) return;
    const parsed = parseMakerDraft({ ...draft, inventory });
    if ("error" in parsed) { setError(parsed.error); return; }
    if (parsed.value.inventory > available) { setError("Your listing exceeds your Base DemoETH balance."); return; }
    setError("");
    onPublish(parsed.value);
  }

  return (
    <section className="desk-panel quote-panel" aria-labelledby="maker-quote-title">
      <div className="panel-heading">
        <h2 id="maker-quote-title">Quote rules</h2>
        <p>Base Sepolia · {quote.inventory ? `Published revision ${quote.revision}` : "No active listing"}</p>
      </div>
      <div className={styles.fundingLine}>
        <p>Wallet inventory <strong>{available !== undefined ? `${displayUnits(available, ETH_DECIMALS)} DemoETH` : "Reading…"}</strong></p>
        {!gate && faucet && !faucet.claimed && faucet.faucet >= faucet.amount ? (
          <button className="text-button" type="button" disabled={busy} onClick={onClaim}>Get {displayUnits(faucet.amount, ETH_DECIMALS)} DemoETH</button>
        ) : null}
      </div>
      {faucet?.claimed ? <p className="action-hint">This wallet has claimed its one-time DemoETH allotment.</p> : null}
      {faucet && !faucet.claimed && faucet.faucet < faucet.amount ? <p className="action-hint">The Base DemoETH faucet has insufficient inventory.</p> : null}
      <form className={styles.form} onSubmit={submit} noValidate aria-describedby={error ? errorId : undefined}>
        <fieldset disabled={busy} className={styles.fields}>
          {ruleFields.map(({ key, label, units }) => (
            <label className={styles.field} key={key}>
              <span>{label} <small>{units}</small></span>
              <input value={key === "inventory" ? inventory : draft[key]} inputMode={key === "windowSeconds" ? "numeric" : "decimal"} autoComplete="off" maxLength={100} required
                onChange={(event) => {
                  const value = event.target.value;
                  if (key === "inventory") setInventoryEdited(true);
                  setDraft((current) => ({ ...current, [key]: value }));
                  setError("");
                }} />
            </label>
          ))}
          <label className={styles.switch}>
            <input type="checkbox" checked={draft.hedgeEnabled} onChange={(event) => { const hedgeEnabled = event.target.checked; setDraft((current) => ({ ...current, hedgeEnabled })); }} />
            <span>Request a Unichain buyback when the fill meets the minimum</span>
          </label>
        </fieldset>
        <p className="action-hint">Saving publishes the inventory shown here. Your DemoETH stays in your wallet until a buyer fills the quote.</p>
        {error ? <p id={errorId} className="action-feedback error" role="alert">{error}</p> : null}
        {gate ?? <div className={styles.actions}>
          <button className="primary-button" type="submit" aria-disabled={busy}>{quote.inventory ? "Save quote rules" : "Publish quote"}</button>
          {quote.inventory > 0n ? <button className="secondary-button" type="button" disabled={busy} onClick={onCancel}>Cancel quote</button> : null}
        </div>}
      </form>
    </section>
  );
}

export function ReserveEditor({ values, busy, gate, onClaim, onChange }: {
  values: Reserve;
  busy: boolean;
  gate: ReactNode;
  onClaim: () => void;
  onChange: (action: "deposit" | "withdraw", amount: bigint) => void;
}) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const errorId = useId();

  function change(action: "deposit" | "withdraw") {
    if (gate || busy) return;
    const amount = parseTokenAmount(input, USD_DECIMALS, MAX_UINT256);
    if (!amount) { setError("Enter a positive DemoUSD amount with up to 6 decimal places."); return; }
    const available = action === "deposit" ? values.walletUsd : values.reserve;
    if (amount > available) { setError(`That amount exceeds your ${action === "deposit" ? "wallet balance" : "reserve"}.`); return; }
    setError("");
    onChange(action, amount);
  }

  return (
    <section className="desk-panel" aria-labelledby="maker-reserve-title">
      <div className="panel-heading"><h2 id="maker-reserve-title">Hedge reserve</h2><p>Unichain Sepolia · Pays for your buybacks.</p></div>
      <dl className={styles.metrics}>
        <div><dt>Your reserve</dt><dd>{displayUnits(values.reserve, USD_DECIMALS)} <small>DemoUSD</small></dd></div>
        <div><dt>Wallet balance</dt><dd>{displayUnits(values.walletUsd, USD_DECIMALS)} <small>DemoUSD</small></dd></div>
      </dl>
      {gate ?? <>
        {values.claimed ? <p className="action-hint">This wallet has claimed its one-time reserve allotment.</p> : values.faucet < DEMO_RESERVE_CLAIM ? (
          <p className="action-hint">The reserve faucet has insufficient DemoUSD for another claim.</p>
        ) : (
          <button className="secondary-button" type="button" disabled={busy} onClick={onClaim}>Claim {displayUnits(DEMO_RESERVE_CLAIM, USD_DECIMALS)} DemoUSD reserve</button>
        )}
        <div className={styles.form}>
          <label className={styles.field}>
            <span>Transfer amount <small>DemoUSD</small></span>
            <input inputMode="decimal" autoComplete="off" maxLength={100} disabled={busy} value={input} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
              onChange={(event) => { setInput(event.target.value); setError(""); }} />
          </label>
          {error ? <p id={errorId} className="action-feedback error" role="alert">{error}</p> : null}
          <div className={styles.actions}>
            <button className="secondary-button" type="button" disabled={busy} onClick={() => change("deposit")}>Deposit</button>
            <button className="secondary-button" type="button" disabled={busy} onClick={() => change("withdraw")}>Withdraw</button>
          </div>
        </div>
      </>}
    </section>
  );
}

export function BuyQuote({ maker, quote, buyable, selfTest, busy, gate, usd, claimedUsd, onClaim, onBuy }: {
  maker: Address;
  quote: MakerQuote;
  buyable: bigint;
  selfTest: boolean;
  busy: boolean;
  gate: ReactNode;
  usd: bigint | undefined;
  claimedUsd: boolean | undefined;
  onClaim: () => void;
  onBuy: (amount: bigint) => void;
}) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const errorId = useId();
  const amount = parseTokenAmount(input, ETH_DECIMALS);
  const amounts = amount && amount <= buyable ? makerFillAmounts(quote, amount) : null;
  const needsDemoUsd = Boolean(amounts && usd !== undefined && usd < amounts.proceeds);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (gate || busy || buyable === 0n || usd === undefined) return;
    if (!amounts || !amount) { setError("Enter a positive DemoETH amount within the available inventory."); return; }
    if (needsDemoUsd) { setError("Your Base DemoUSD balance is smaller than the taker cost."); return; }
    setError("");
    onBuy(amount);
  }

  return (
    <section className="desk-panel proof-panel" aria-labelledby="buyer-title">
      <div className="panel-heading">
        <h2 id="buyer-title">{selfTest ? "Buy from your quote" : "Fill maker quote"}</h2>
        <p>Base Sepolia · <a href={`${explorers.base}/address/${maker}`} title={maker} target="_blank" rel="noreferrer">{shortAddress(maker)}</a></p>
      </div>
      {quote.inventory === 0n ? <p className="action-hint">This maker has no active inventory.</p> : <>
        <dl className={styles.metrics}>
          <div><dt>Available to buy</dt><dd>{displayUnits(buyable, ETH_DECIMALS)} <small>DemoETH</small></dd></div>
          <div><dt>Ask per DemoETH</dt><dd>{displayUnits(quote.askPrice, USD_DECIMALS)} <small>DemoUSD</small></dd></div>
        </dl>
        <p className="action-hint">{quote.hedgeEnabled ? `Buybacks start at ${displayUnits(quote.minimumFill, ETH_DECIMALS)} DemoETH, with a ${displayUnits(quote.maxBuybackPrice, USD_DECIMALS)} DemoUSD per DemoETH limit and a ${quote.windowSeconds}s window.` : "The maker has turned hedging off for this quote."}</p>
        {selfTest ? <p className="action-hint">Self-test · Base transfers use the same wallet. An executed buyback still spends your Unichain reserve.</p> : null}
        {buyable === 0n ? <p className="action-hint">The maker needs DemoETH and an active approval to fill this listing.</p> : (
          <form className={styles.form} onSubmit={submit} noValidate>
            <label className={styles.field}>
              <span>Buy amount <small>DemoETH</small></span>
              <input inputMode="decimal" autoComplete="off" maxLength={100} required disabled={busy} value={input} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
                onChange={(event) => { setInput(event.target.value); setError(""); }} />
            </label>
            {amounts ? <dl className={styles.fillTerms}>
              <div><dt>You pay on Base</dt><dd>{displayUnits(amounts.proceeds, USD_DECIMALS)} DemoUSD</dd></div>
              <div><dt>Buyback</dt><dd>{amounts.hedge === "requested" ? `Up to ${displayUnits(amounts.cap, USD_DECIMALS)} DemoUSD` : amounts.hedge === "disabled" ? "Hedging disabled" : "Below minimum hedge size"}</dd></div>
            </dl> : null}
            {error ? <p id={errorId} className="action-feedback error" role="alert">{error}</p> : null}
            {gate ?? <div className={styles.actions}>
              <button className="primary-button" type="submit" aria-disabled={busy || needsDemoUsd}>{selfTest ? "Run self-test fill" : "Buy DemoETH"}</button>
              {!claimedUsd ? <button className="secondary-button" type="button" disabled={busy} onClick={onClaim}>Get 5,000 DemoUSD</button> : null}
            </div>}
            {needsDemoUsd ? <p className="action-hint">{claimedUsd ? "Your wallet needs more Base DemoUSD for this amount." : "Claim DemoUSD or enter a smaller amount."}</p> : null}
          </form>
        )}
      </>}
      {!selfTest ? <Link className="text-button" href="/maker">Publish your own quote</Link> : null}
    </section>
  );
}
