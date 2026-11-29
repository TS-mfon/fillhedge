import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { Hash } from "viem";
import { getDeployment } from "../../lib/demo-deployment";
import {
  displayUnits, ETH_DECIMALS, explorers, isMakerSelfTest, networkNames, proofProgress, proofStages,
  SALE_AMOUNT, SALE_PROCEEDS, USD_DECIMALS, type RunProof, type StageState,
} from "../../lib/demo-model";
import { getMakerDeployment } from "../../lib/maker-deployment";
import { demoScenarios, readReceiptReference, receiptSharePath, runResult, saleConfirmationIssue, type ReceiptSharePage } from "../../lib/receipt-presentation";

type Network = keyof typeof networkNames;
type StepState = StageState | "unconfirmed";

const networkRoles = { base: "Your sale", lasna: "The instruction", unichain: "The buyback" };
const stageLabels = {
  waiting: "Not started yet", awaiting: "Waiting for confirmation", confirmed: "Confirmed",
  refused: "Refused", unavailable: "Network response delayed", skipped: "Skipped", unconfirmed: "Delivery unconfirmed",
};
const timestampFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" });
const demoDeployment = getDeployment();
const makerDeployment = getMakerDeployment();

export function ProofTrail({
  hash, proof, enabled, error, reload, lookup, invalidInitialHash, inlineLookup = false, sharePath, demo = false,
}: {
  hash: Hash | null;
  proof: RunProof | null;
  enabled: boolean;
  error: string | null;
  reload: () => void;
  lookup: (value: Hash) => void;
  invalidInitialHash: boolean;
  inlineLookup?: boolean;
  sharePath?: ReceiptSharePage;
  demo?: boolean;
}) {
  const [lookupValue, setLookupValue] = useState(hash ?? "");
  const [lookupError, setLookupError] = useState(invalidInitialHash ? "Enter a Base transaction hash or a FillHedge receipt link." : "");
  const [copyResult, setCopyResult] = useState<{ hash: Hash; copied: boolean } | null>(null);
  const lookupId = useId();
  const origin = proof?.origin ?? null;
  const callback = proof?.callback;
  const selfTest = isMakerSelfTest(origin);
  const result = runResult(proof, Date.now() / 1_000);
  const [originState, reactiveState, callbackState] = proofStages(proof, enabled && Boolean(hash) && !error);
  const originIssue = saleConfirmationIssue(proof, error);
  const buybackState = result?.status === "Delivery unconfirmed" ? "unconfirmed" : callbackState;
  const progress = proofProgress(proof);
  const sharePage = sharePath ?? (origin?.kind === "maker" || (!origin && inlineLookup) ? "/evidence" : "/app");
  const shareHref = hash ? receiptSharePath(sharePage, hash) : null;
  const quantity = origin ? displayUnits(origin.amountOut, ETH_DECIMALS) : displayUnits(SALE_AMOUNT, ETH_DECIMALS);
  const salePrice = origin ? displayUnits(origin.saleProceeds, USD_DECIMALS) : displayUnits(SALE_PROCEEDS, USD_DECIMALS);
  const saleSummary = selfTest ? "The maker used the same wallet to test both sides of the sale."
    : origin || demo ? `Buyer takes ${quantity} DemoETH and pays ${salePrice} DemoUSD.`
    : "A buyer purchases the maker’s listed inventory on Base.";
  const buybackSummary = demo || origin ? `Replaces ${quantity} DemoETH if the purchase stays within the maker’s limit.`
    : "Uniswap tries to replace the inventory within the maker’s spending limit.";

  function submitLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled) return;
    const transaction = readReceiptReference(lookupValue, window.location.origin);
    if (!transaction) {
      setLookupError("Enter a Base transaction hash or a FillHedge receipt link.");
      return;
    }
    setLookupValue(transaction);
    setLookupError("");
    lookup(transaction);
  }

  async function copyProof() {
    if (!hash || !shareHref) return;
    try {
      await navigator.clipboard.writeText(new URL(shareHref, window.location.origin).href);
      setCopyResult({ hash, copied: true });
    } catch {
      setCopyResult({ hash, copied: false });
    }
  }

  const lookupForm = (
    <form className="proof-lookup-form" onSubmit={submitLookup} noValidate>
      <label htmlFor={lookupId}>Base transaction hash or receipt link</label>
      <div className="lookup-controls">
        <input id={lookupId} placeholder="0x… or a receipt link" autoComplete="off" autoCapitalize="none" spellCheck={false}
          value={lookupValue} maxLength={512} disabled={!enabled} onChange={(event) => { setLookupValue(event.target.value); setLookupError(""); }}
          aria-invalid={Boolean(lookupError)} aria-describedby={lookupError ? `${lookupId}-error` : undefined} />
        <button type="submit" className="secondary-button" disabled={!enabled}>Check sale</button>
      </div>
      {lookupError ? <p id={`${lookupId}-error`} className="action-feedback error" role="alert">{lookupError}</p> : null}
    </form>
  );

  return (
    <section className={`desk-panel proof-panel${inlineLookup ? " proof-panel-evidence" : ""}`} aria-labelledby="proof-title">
      <div className="panel-heading proof-heading">
        <div>
          <h2 id="proof-title" tabIndex={-1}>{demo ? "2. AUTOMATED REACTIVE FLOW" : "What happened"}</h2>
          <p>{demo ? "Real-time cross-chain execution from sale to inventory replacement." : "See who bought the inventory and what happened to the buyback."}</p>
        </div>
      </div>
      {inlineLookup ? lookupForm : null}

      {demo || hash ? (
        <ol className="proof-rail">
          <ProofStep network="base" title={selfTest ? "Step 1: Self-test sale" : "Step 1: Inventory Sold"}
            state={originIssue ? "unavailable" : originState} stateLabel={origin ? selfTest ? "Test confirmed" : "Sale completed" : originIssue ?? undefined}>{saleSummary}</ProofStep>
          <ProofStep network="lasna" title="Step 2: Reactive Event Trigger" state={reactiveState} stateLabel={proof?.reactive ? "Instruction sent" : undefined}>
            {reactiveState === "skipped" ? "This sale did not request a buyback." : "Reactive detects the sale and sends the buyback instruction."}
          </ProofStep>
          <ProofStep network="unichain" title="Step 3: Uniswap v3 Buyback" state={buybackState}
            stateLabel={callback || buybackState === "unconfirmed" ? result?.status : undefined}>
            {buybackState === "skipped" ? "The original sale remains settled." : buybackSummary}
          </ProofStep>
        </ol>
      ) : null}

      {result ? (
        <div className="proof-result" data-tone={result.tone} aria-live="polite">
          <p className="proof-result-label">Net Result</p>
          <h3>{result.title}</h3>
          <p>{result.explanation}</p>
          {result.amounts ? <dl className="proof-economics" aria-label="Sale amounts">
            <div><dt>Sold</dt><dd>{result.amounts.sold}</dd></div>
            <div><dt>Received</dt><dd>{result.amounts.received}</dd></div>
            <div><dt>Spent</dt><dd>{result.amounts.spent}</dd></div>
          </dl> : null}
          {result.spread !== null ? <p className="proof-result-total"><strong>Spread before gas</strong> {result.spread}</p> : null}
          {result.remaining ? <p className="proof-result-total"><strong>Still to buy back</strong> {result.remaining}</p> : null}
        </div>
      ) : null}

      <div className="proof-footer">
        {error ? <p className="action-feedback error" role="alert">{error}</p> : null}
        {proof?.unavailable?.length && !error ? <p className="action-feedback" role="status">Reading receipts again on {proof.unavailable.join(" and ")}.</p> : null}
        {shareHref && hash && enabled ? (
          <>
            <details className="lookup proof-technical">
              <summary>Show technical details</summary>
              <p>{progress.confirmed} of {progress.expected} expected {progress.expected === 1 ? "receipt" : "receipts"} found.</p>
              <TechnicalProof hash={hash} proof={proof} />
            </details>
            <div className="proof-actions">
              <button type="button" className="text-button" onClick={reload}>Refresh status</button>
              <button type="button" className="text-button" onClick={() => void copyProof()}>Copy receipt link</button>
              <span role="status">{copyResult?.hash === hash ? (copyResult.copied ? "Link copied" : <a href={shareHref}>Open shareable receipt</a>) : null}</span>
            </div>
          </>
        ) : null}
        {!inlineLookup && enabled ? (
          <details className="lookup" open={invalidInitialHash || undefined}>
            <summary>Check a past sale</summary>
            {lookupForm}
          </details>
        ) : null}
        {!enabled ? <p>Sale receipts will be available when the testnet demo opens.</p> : null}
      </div>
    </section>
  );
}

function ProofStep({ network, title, state, stateLabel, children }: {
  network: Network;
  title: string;
  state: StepState;
  stateLabel?: string;
  children: ReactNode;
}) {
  return (
    <li className="proof-step" data-state={state}>
      <span className={`network-icon network-${network}`} aria-hidden="true" />
      <div className="step-body">
        <div className="step-heading">
          <div><span className="network-name">{networkNames[network]} <span aria-hidden="true">·</span> {networkRoles[network]}</span><h3>{title}</h3></div>
          <span className="step-status">{stateLabel ?? stageLabels[state]}</span>
        </div>
        <p>{children}</p>
      </div>
    </li>
  );
}

function UtcTimestamp({ seconds }: { seconds: number }) {
  const date = new Date(seconds * 1_000);
  return <time dateTime={date.toISOString()}>{timestampFormat.format(date)} UTC</time>;
}

function TechnicalProof({ hash, proof }: { hash: Hash; proof: RunProof | null }) {
  const origin = proof?.origin;
  const deployment = origin?.kind === "maker" ? makerDeployment : demoDeployment;
  if (!origin) return <p>Base transaction being checked <code>{hash}</code></p>;
  const receipts = [
    ["base", origin, deployment?.base.desk],
    ["lasna", proof?.reactive, deployment?.lasna.reactor],
    ["unichain", proof?.callback, deployment?.unichain.vault],
  ] as const;

  return (
    <>
      <dl className="proof-facts">
        <div><dt>Fill ID</dt><dd><code>{origin.fillId}</code></dd></div>
        <div><dt>Buyer</dt><dd><a href={`${explorers.base}/address/${origin.buyer}`} target="_blank" rel="noreferrer">{origin.buyer}</a></dd></div>
        {origin.kind === "maker" ? (
          <>
            <div><dt>Maker</dt><dd><a href={`${explorers.base}/address/${origin.maker}`} target="_blank" rel="noreferrer">{origin.maker}</a></dd></div>
            <div><dt>Listing revision</dt><dd>{origin.revision}</dd></div>
            <div><dt>Minimum buyback quantity</dt><dd>{displayUnits(origin.minimumFill, ETH_DECIMALS)} DemoETH</dd></div>
          </>
        ) : <div><dt>Example</dt><dd>{demoScenarios[origin.scenario].title}</dd></div>}
        <div><dt>Maximum spend</dt><dd>{displayUnits(origin.maxSpend, USD_DECIMALS)} DemoUSD</dd></div>
        <div><dt>Deadline</dt><dd>{origin.deadline > 0 ? <UtcTimestamp seconds={origin.deadline} /> : "No buyback requested"}</dd></div>
        {proof?.callback ? <div><dt>Base sale to buyback by block time</dt><dd>{proof.callback.timestamp - origin.timestamp}s</dd></div> : null}
      </dl>
      {receipts.map(([network, receipt, address]) => (
        <section className="proof-chain-detail" key={network}>
          <h3>{networkNames[network]}</h3>
          {receipt ? (
            <>
              <p><UtcTimestamp seconds={receipt.timestamp} /></p>
              <a href={`${explorers[network]}/tx/${receipt.hash}`} target="_blank" rel="noreferrer" aria-label={`View ${networkNames[network]} transaction ${receipt.hash}`}><code>{receipt.hash}</code></a>
            </>
          ) : <p>{origin.kind === "maker" && origin.decision !== 1 ? "Buyback skipped" : "Waiting for receipt"}</p>}
          {address ? <p>Contract <a href={`${explorers[network]}/address/${address}`} target="_blank" rel="noreferrer"><code>{address}</code></a></p> : null}
        </section>
      ))}
    </>
  );
}
