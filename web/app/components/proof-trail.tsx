import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { Hash } from "viem";
import {
  displayUnits, ETH_DECIMALS, explorers, isMakerSelfTest, makerSkipReason, networkNames, outcomeNames, proofProgress, proofStages,
  quoteScenarios, readTransactionHash, shortAddress, USD_DECIMALS, type RunProof, type StageState,
} from "../../lib/demo-model";
import { receiptEconomics } from "../../lib/receipt-economics";

type Network = keyof typeof networkNames;

const stageLabels = { waiting: "Waiting", awaiting: "Awaiting receipt", confirmed: "Confirmed", refused: "Refused", unavailable: "RPC unavailable", skipped: "Skipped" };
const utcTime = new Intl.DateTimeFormat("en-GB", { timeStyle: "medium", timeZone: "UTC" });

export function ProofTrail({ hash, proof, enabled, error, reload, lookup, invalidInitialHash, inlineLookup = false, sharePath }: {
  hash: Hash | null;
  proof: RunProof | null;
  enabled: boolean;
  error: string | null;
  reload: () => void;
  lookup: (value: Hash) => void;
  invalidInitialHash: boolean;
  inlineLookup?: boolean;
  sharePath?: "/app" | "/evidence";
}) {
  const [lookupValue, setLookupValue] = useState(hash ?? "");
  const [lookupError, setLookupError] = useState(invalidInitialHash ? "The URL needs a 32-byte Base transaction hash." : "");
  const [copyResult, setCopyResult] = useState<{ hash: Hash; copied: boolean } | null>(null);
  const lookupId = useId();
  const { origin, reactive, callback } = proof ?? { origin: null, reactive: null, callback: null };
  const [originState, reactiveState, callbackState] = proofStages(proof, enabled && Boolean(hash) && !error);
  const progress = proofProgress(proof);
  const skipReason = makerSkipReason(origin);
  const selfTest = isMakerSelfTest(origin);
  const saleTitle = selfTest ? "Self-test fill" : origin?.kind === "maker" ? "Maker sale" : "Quote fill";
  const path = sharePath ?? (origin?.kind === "maker" || (!origin && inlineLookup) ? "/evidence" : "/app");
  const shareHref = hash ? `${path}?tx=${hash}` : null;
  const elapsed = origin && callback ? callback.timestamp - origin.timestamp : null;
  const economics = receiptEconomics(proof);

  function submitLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled) return;
    const transaction = readTransactionHash(lookupValue);
    if (!transaction) {
      setLookupError("Enter a 32-byte transaction hash that starts with 0x.");
      return;
    }
    setLookupValue(transaction);
    setLookupError("");
    lookup(transaction);
  }

  async function copyProof() {
    if (!hash || !shareHref) return;
    const link = new URL(shareHref, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      setCopyResult({ hash, copied: true });
    } catch {
      setCopyResult({ hash, copied: false });
    }
  }

  const lookupForm = (
    <form className="proof-lookup-form" onSubmit={submitLookup} noValidate>
      <label htmlFor={lookupId}>Base Sepolia transaction hash</label>
      <div className="lookup-controls">
        <input id={lookupId} placeholder="0x…" autoComplete="off" autoCapitalize="none" spellCheck={false} value={lookupValue} maxLength={70} disabled={!enabled}
          onChange={(event) => setLookupValue(event.target.value)} aria-invalid={Boolean(lookupError)} aria-describedby={lookupError ? `${lookupId}-error` : undefined} />
        <button type="submit" className="secondary-button" disabled={!enabled}>Look up</button>
      </div>
      {lookupError ? <p id={`${lookupId}-error`} className="action-feedback error" role="alert">{lookupError}</p> : null}
    </form>
  );

  return (
    <section className={`desk-panel proof-panel${inlineLookup ? " proof-panel-evidence" : ""}`} aria-labelledby="proof-title">
      <div className="panel-heading proof-heading">
        <div>
          <h2 id="proof-title" tabIndex={-1}>Transaction proof</h2>
          <p>{skipReason ? "This fill completed on Base Sepolia." : "Follow a Base fill and any downstream hedge receipts."}</p>
        </div>
        <span className="receipt-count" aria-live="polite">{progress.confirmed}/{progress.expected} {progress.expected === 1 ? "receipt" : "receipts"}</span>
      </div>

      {inlineLookup ? lookupForm : null}

      <ol className="proof-rail">
        <ProofStep network="base" title={saleTitle} state={originState} hash={origin?.hash ?? hash} timestamp={origin?.timestamp}>
          {origin ? (
            <>
              <p>{selfTest
                ? `${displayUnits(origin.amountOut, ETH_DECIMALS)} DemoETH tested. The Base transfers used the same wallet.`
                : `${displayUnits(origin.amountOut, ETH_DECIMALS)} DemoETH sold for ${displayUnits(origin.saleProceeds, USD_DECIMALS)} DemoUSD.`}</p>
              {origin.kind === "maker" ? <p>{skipReason ?? "This fill was eligible for a hedge."}</p> : null}
              <dl className="proof-facts">
                {origin.kind === "maker" ? (
                  <>
                    <div><dt>Maker</dt><dd><a href={`${explorers.base}/address/${origin.maker}`} title={origin.maker} target="_blank" rel="noreferrer">{shortAddress(origin.maker)}</a></dd></div>
                    <div><dt>Quote revision</dt><dd>{origin.revision}</dd></div>
                    <div><dt>Minimum hedge size</dt><dd>{displayUnits(origin.minimumFill, ETH_DECIMALS)} DemoETH</dd></div>
                  </>
                ) : <div><dt>Scenario</dt><dd>{quoteScenarios[origin.scenario].title}</dd></div>}
                <div><dt>Fill ID</dt><dd title={origin.fillId}>{shortAddress(origin.fillId)}</dd></div>
                <div><dt>Buyer</dt><dd><a href={`${explorers.base}/address/${origin.buyer}`} title={origin.buyer} target="_blank" rel="noreferrer">{shortAddress(origin.buyer)}</a></dd></div>
              </dl>
            </>
          ) : <p>The desk transfers DemoETH to the buyer.</p>}
        </ProofStep>

        {progress.expected === 3 ? (
          <>
            <ProofStep network="lasna" title="Hedge request" state={reactiveState} hash={reactive?.hash} timestamp={reactive?.timestamp}>
              {reactive && origin ? (
                <>
                  <p>Reactive forwarded the {displayUnits(origin.maxSpend, USD_DECIMALS)} DemoUSD cap for this fill.</p>
                  <dl className="proof-facts">
                    <div><dt>Deadline</dt><dd><time title={new Date(origin.deadline * 1_000).toISOString()} dateTime={new Date(origin.deadline * 1_000).toISOString()}>{utcTime.format(origin.deadline * 1_000)} UTC</time></dd></div>
                  </dl>
                </>
              ) : <p>Reactive relays the fill and its spend cap.</p>}
            </ProofStep>

            <ProofStep network="unichain" title="Hedge result" state={callbackState} hash={callback?.hash} timestamp={callback?.timestamp} stateLabel={callback ? outcomeNames[callback.outcome] : undefined}>
              {callback ? (
                <p>Bought {displayUnits(callback.amountBought, ETH_DECIMALS)} DemoETH. Spent {displayUnits(callback.amountSpent, USD_DECIMALS)} DemoUSD.</p>
              ) : <p>The vault records the swap or its refusal.</p>}
            </ProofStep>
          </>
        ) : null}
      </ol>

      {economics ? (
        <dl className="proof-economics" aria-label="Hedge economics">
          <div><dt>DemoETH sold</dt><dd>{economics.sold}</dd></div>
          <div><dt>DemoETH bought</dt><dd>{economics.bought ?? "Pending"}</dd></div>
          <div><dt>DemoETH exposure</dt><dd>{economics.exposure}</dd></div>
          <div><dt>Spread before gas</dt><dd>{economics.spread === null ? "—" : `${economics.spread} DemoUSD`}</dd></div>
        </dl>
      ) : null}

      <div className="proof-footer">
        {elapsed !== null ? <p className="elapsed">{elapsed}s from Base fill to Unichain result by block time</p> : null}
        {error ? <p className="action-feedback error" role="alert">{error}</p> : null}
        {proof?.unavailable?.length && !error ? <p className="action-feedback" role="status">Retrying receipt reads on {proof.unavailable.join(" and ")}.</p> : null}
        {hash && enabled ? (
          <div className="proof-actions">
            <button type="button" className="text-button" onClick={reload}>Refresh proof</button>
            <button type="button" className="text-button" onClick={() => void copyProof()}>Copy proof link</button>
            <span role="status">{copyResult?.hash === hash ? (copyResult.copied ? "Link copied" : <a href={shareHref ?? undefined}>Open shareable proof link</a>) : null}</span>
          </div>
        ) : null}
        {!inlineLookup && enabled ? (
          <details className="lookup" open={invalidInitialHash || undefined}>
            <summary>Look up a Base transaction</summary>
            {lookupForm}
          </details>
        ) : null}
        {!enabled ? <p>Receipt lookup opens when the testnet contracts are available.</p> : null}
      </div>
    </section>
  );
}

function ProofStep({ network, title, state, hash, timestamp, stateLabel, children }: {
  network: Network;
  title: string;
  state: StageState;
  hash?: Hash | null;
  timestamp?: number;
  stateLabel?: string;
  children: ReactNode;
}) {
  return (
    <li className="proof-step" data-state={state}>
      <span className={`network-icon network-${network}`} aria-hidden="true" />
      <div className="step-body">
        <div className="step-heading">
          <div><span className="network-name">{networkNames[network]}</span><h3>{title}</h3></div>
          <span className="step-status" role={network === "unichain" ? "status" : undefined}>{stateLabel ?? stageLabels[state]}</span>
        </div>
        {children}
        {hash ? (
          <div className="receipt-meta">
            <a href={`${explorers[network]}/tx/${hash}`} title={hash} target="_blank" rel="noreferrer" aria-label={`View ${networkNames[network]} transaction ${hash}`}>
              {shortAddress(hash)}<span aria-hidden="true"> ↗</span>
            </a>
            {timestamp !== undefined ? <time dateTime={new Date(timestamp * 1_000).toISOString()}>{utcTime.format(timestamp * 1_000)} UTC</time> : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}
