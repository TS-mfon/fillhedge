"use client";

import { useEffect, useState, type FormEvent } from "react";
import { fetchJson } from "../../lib/client-request";
import type { RefillDeployment, RefillProof } from "../../lib/refill-model";
import { formatDemoUsd, paymentQuery, paymentReference, resultCopy, type PaymentReference } from "./refill-presentation";
import styles from "./refill.module.css";

export type ReceiptSelection = PaymentReference & { source: "demo" | "wallet" | "lookup"; saved?: RefillProof };

type ReceiptProgress = { proof: RefillProof | null; problem: string; paused: boolean; failed: boolean };
const empty: ReceiptProgress = { proof: null, problem: "", paused: false, failed: false };

export function useRefillReceipt(selection: ReceiptSelection | null) {
  const [progress, setProgress] = useState<(ReceiptProgress & { selection: ReceiptSelection }) | null>(null);
  useEffect(() => {
    if (!selection || selection.saved) return;
    const current = selection;
    const controller = new AbortController();
    const deadline = Date.now() + 150_000;
    let retry: ReturnType<typeof setTimeout>;
    let proof: RefillProof | null = null;

    async function poll() {
      let problem = "";
      let terminal = false;
      try {
        const response = await fetchJson(`/api/refill/run?${paymentQuery(current, "hash")}`, controller.signal, 25_000);
        if (response.ok) {
          const latest = response.body as RefillProof;
          proof = {
            origin: latest.origin ?? proof?.origin ?? null,
            request: latest.request ?? proof?.request ?? null,
            result: latest.result ?? proof?.result ?? null,
            unavailable: latest.unavailable,
          };
          terminal = Boolean(proof.result && proof.request);
        } else {
          problem = responseMessage(response.body, "The receipt is temporarily unavailable.");
          terminal = response.status < 500 && response.status !== 429;
        }
      } catch {
        problem = "The testnet connection was interrupted. We’ll try again.";
      }
      if (controller.signal.aborted) return;
      const paused = !terminal && Date.now() >= deadline;
      setProgress({ selection: current, proof, problem, paused, failed: Boolean(problem && terminal) });
      if (!terminal && !paused) retry = setTimeout(poll, 5_000);
    }

    void poll();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [selection]);

  if (selection?.saved) return { ...empty, proof: selection.saved };
  return progress?.selection === selection && progress ? progress : empty;
}

export function responseMessage(body: unknown, fallback: string) {
  return body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : fallback;
}

const baseExplorer = "https://sepolia.basescan.org";
const lasnaExplorer = "https://lasna.reactscan.net";

const sample = [
  { label: "Starting balance", amount: "100", width: "100%" },
  { label: "After payment", amount: "20", width: "20%" },
  { label: "After refill", amount: "100", width: "100%" },
];

function BalanceStrip({ items }: { items: { label: string; amount: string; width?: string }[] }) {
  return (
    <dl className={styles.balanceStrip}>
      {items.map(({ label, amount, width }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{amount}</dd>
          {width && <div className={styles.balanceBar} aria-hidden="true"><i style={{ width }} /></div>}
        </div>
      ))}
    </dl>
  );
}

function ReceiptDetails({
  proof, selection, deployment,
}: {
  proof: RefillProof;
  selection: ReceiptSelection;
  deployment: RefillDeployment | null;
}) {
  const [copy, setCopy] = useState("");
  const href = `/?${paymentQuery({ hash: selection.hash, logIndex: proof.origin?.logIndex ?? selection.logIndex })}`;
  const entries = [
    { label: "Payment", hash: proof.origin?.hash, explorer: baseExplorer },
    { label: "Refill request", hash: proof.request?.hash, explorer: lasnaExplorer },
    { label: "Balance check and result", hash: proof.result?.hash, explorer: baseExplorer },
  ];

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
      setCopy("Receipt link copied.");
    } catch {
      setCopy("Open the receipt to copy its address.");
    }
  }

  return (
    <details className={styles.details}>
      <summary>Show technical details</summary>
      <dl className={styles.technicalList}>
        {entries.map(({ label, hash, explorer }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{hash ? <a href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer">{hash}</a> : "Awaiting receipt"}</dd>
          </div>
        ))}
        {proof.origin && <div><dt>Payment log index</dt><dd>{proof.origin.logIndex}</dd></div>}
        {deployment && (
          <div>
            <dt>Contracts</dt>
            <dd className={styles.inlineLinks}>
              <a href={`${baseExplorer}/address/${deployment.base.vault}`} target="_blank" rel="noreferrer">Base reserve</a>
              <a href={`${lasnaExplorer}/address/${deployment.lasna.reactor}`} target="_blank" rel="noreferrer">Lasna watcher</a>
            </dd>
          </div>
        )}
      </dl>
      <div className={styles.inlineLinks}>
        <button type="button" className={styles.quietButton} onClick={copyLink}>Copy receipt link</button>
        <a href={href}>Open receipt</a>
        <small role="status">{copy}</small>
      </div>
    </details>
  );
}

export function ReceiptPanel({
  selection, progress, deployment, demoMode, onLookup, invalidInitial,
}: {
  selection: ReceiptSelection | null;
  progress: ReceiptProgress;
  deployment: RefillDeployment | null;
  demoMode: boolean;
  onLookup: (reference: PaymentReference) => void;
  invalidInitial: boolean;
}) {
  const [lookupError, setLookupError] = useState(invalidInitial ? "Enter a valid Base Sepolia payment hash." : "");
  const { proof, problem, paused, failed } = progress;
  const result = proof?.result;
  const outcome = result && resultCopy(result);

  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const hash = String(form.get("payment") ?? "").trim();
    const index = String(form.get("log") ?? "").trim();
    const reference = paymentReference(hash, index || undefined);
    if (!reference) {
      setLookupError("Enter a valid Base Sepolia payment hash and, if needed, the log index.");
      return;
    }
    setLookupError("");
    onLookup(reference);
  }

  return (
    <section className={styles.panel} aria-labelledby="refill-receipt-title">
      <div className={styles.panelHeading}>
        <h2 id="refill-receipt-title">What happened</h2>
        {(result || (!selection && demoMode)) && <span>DemoUSD</span>}
      </div>
      {!selection && (
        demoMode ? <>
          <p className={styles.muted}>Expected balances for the example payment.</p>
          <BalanceStrip items={sample} />
          <p className={styles.note}>A confirmed payment and its refill will appear here.</p>
        </> : <p className={styles.emptyReceipt}>Send a payment with your wallet or look up a past payment to see its result.</p>
      )}
      {selection && (
        <>
          <div className={styles.receiptStatus} role="status" aria-atomic="true">
            {outcome ? (
              <div className={styles.outcome} data-tone={outcome.tone}>
                <h3>{outcome.title}</h3>
                <p>{outcome.description}</p>
              </div>
            ) : failed ? <h3>Receipt unavailable</h3> : <>
              <h3>{proof?.origin ? "Payment confirmed" : "Awaiting payment receipt"}</h3>
              <p className={styles.muted}>
                {proof?.origin
                  ? proof.request ? "Reactive asked Base to check the wallet. Awaiting the result." : "Awaiting the refill request. Only payments covered by an active rule are watched."
                  : "The payment will appear when Base Sepolia confirms it."}
              </p>
            </>}
          </div>
          {result && proof.origin && (
            <BalanceStrip items={[
              { label: "Payment", amount: formatDemoUsd(proof.origin.amount) },
              { label: "Balance at check", amount: formatDemoUsd(result.balanceBefore) },
              { label: "After check", amount: formatDemoUsd(result.balanceAfter) },
            ]} />
          )}
          {!failed && <ol className={styles.stages} aria-label="Receipt progress">
            <li data-done={Boolean(proof?.origin)}><span>Payment</span><small>{proof?.origin ? "Confirmed on Base" : "Waiting for Base"}</small></li>
            <li data-done={Boolean(proof?.request)}><span>Refill request</span><small>{proof?.request ? "Confirmed on Lasna" : "Waiting for Lasna"}</small></li>
            <li data-done={Boolean(result)}><span>Balance check</span><small>{result ? "Confirmed on Base" : "Awaiting result"}</small></li>
          </ol>}
          {proof?.unavailable?.length ? <p className={styles.note}>{proof.unavailable.join(" and ")} receipt lookup is temporarily unavailable.</p> : null}
          {problem && <p className={styles.notice} role="status">{problem}</p>}
          {paused && <p className={styles.note}>Automatic refresh paused. <button type="button" className={styles.quietButton} onClick={() => onLookup(selection)}>Refresh receipt</button></p>}
          {proof?.origin && <ReceiptDetails key={`${selection.hash}:${proof.origin.logIndex}`} proof={proof} selection={selection} deployment={deployment} />}
        </>
      )}
      <details className={styles.details} open={lookupError ? true : undefined}>
        <summary>Check a past payment</summary>
        <form className={styles.lookup} onSubmit={lookup}>
          <label>Base Sepolia transaction hash<input name="payment" placeholder="0x…" maxLength={66} spellCheck={false} required /></label>
          <label>Log index if the transaction includes several payments<input name="log" inputMode="numeric" maxLength={10} placeholder="Optional" /></label>
          <button className={styles.secondary} type="submit">Find receipt</button>
          {lookupError && <p role="alert" className={styles.notice}>{lookupError}</p>}
        </form>
      </details>
    </section>
  );
}
