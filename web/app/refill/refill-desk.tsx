"use client";

import { useEffect, useState } from "react";
import { fetchJson } from "../../lib/client-request";
import { DEMO_MINIMUM, DEMO_PAYMENT, DEMO_TARGET, type RefillDemoAvailability, type RefillDeployment, type RefillProof } from "../../lib/refill-model";
import { formatDemoUsd, paymentReference, type PaymentReference } from "./refill-presentation";
import { ReceiptPanel, responseMessage, useRefillReceipt, type ReceiptSelection } from "./receipt";
import { RefillWallet } from "./refill-wallet";
import styles from "./refill.module.css";

type Props = {
  deployment: RefillDeployment | null;
  previousPayment: RefillProof | null;
  initialReference: PaymentReference | null;
  invalidInitial: boolean;
  initialWalletMode: boolean;
};

export function RefillDesk({ deployment, previousPayment, initialReference, invalidInitial, initialWalletMode }: Props) {
  const [mode, setMode] = useState(initialWalletMode ? "wallet" : "demo");
  const previous = previousPayment?.origin;
  const initialSaved = initialReference && previous?.hash.toLowerCase() === initialReference.hash.toLowerCase()
    && (initialReference.logIndex === undefined || previous.logIndex === initialReference.logIndex);
  const [selection, setSelection] = useState<ReceiptSelection | null>(
    initialReference ? { ...initialReference, source: "lookup", saved: initialSaved ? previousPayment ?? undefined : undefined } : null,
  );
  const progress = useRefillReceipt(selection);
  const pendingDemo = selection?.source === "demo" && !progress.proof?.result && !progress.paused && !progress.failed;

  return (
    <div id="refill-desk">
      <div className={styles.modes} role="group" aria-label="Choose how to use Wallet Refill">
        <button type="button" aria-pressed={mode === "demo"} onClick={() => setMode("demo")}>Try the example</button>
        <button type="button" aria-pressed={mode === "wallet"} onClick={() => setMode("wallet")}>Use my wallet</button>
      </div>
      <div className={styles.desk}>
        <div hidden={mode !== "demo"}>
          <DemoPanel
            enabled={Boolean(deployment?.demo) && mode === "demo"}
            configured={Boolean(deployment?.demo)}
            pending={Boolean(pendingDemo)}
            onPayment={(reference) => setSelection({ ...reference, source: "demo" })}
            onPrevious={previous && previousPayment ? () => setSelection({
              hash: previous.hash, logIndex: previous.logIndex, source: "lookup", saved: previousPayment,
            }) : undefined}
          />
        </div>
        {mode === "wallet" && (
          <RefillWallet deployment={deployment} onPayment={(reference) => setSelection({ ...reference, source: "wallet" })} />
        )}
        <ReceiptPanel
          selection={selection}
          progress={progress}
          deployment={deployment}
          demoMode={mode === "demo"}
          onLookup={(reference) => setSelection({ ...reference, source: "lookup" })}
          invalidInitial={invalidInitial}
        />
      </div>
    </div>
  );
}

function DemoPanel({
  enabled, configured, pending, onPayment, onPrevious,
}: {
  enabled: boolean;
  configured: boolean;
  pending: boolean;
  onPayment: (reference: PaymentReference) => void;
  onPrevious?: () => void;
}) {
  const [availability, setAvailability] = useState<RefillDemoAvailability | null>(null);
  const [sending, setSending] = useState(false);
  const [revision, refresh] = useState(0);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (!enabled || pending || sending) return;
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetchJson("/api/refill/demo", controller.signal, 15_000);
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error("Availability lookup failed");
        setAvailability(response.body as RefillDemoAvailability);
      } catch {
        if (!controller.signal.aborted) setAvailability({ available: false, reason: "The testnet connection is unavailable." });
      }
    }
    void check();
    return () => controller.abort();
  }, [enabled, pending, sending, revision]);

  async function send() {
    setSending(true);
    setProblem("");
    setAvailability(null);
    try {
      const response = await fetch("/api/refill/demo", { method: "POST", cache: "no-store", signal: AbortSignal.timeout(30_000) });
      const body = await response.json();
      if (!response.ok) throw new Error(responseMessage(body, "The demo could not submit the payment."));
      const reference = paymentReference(body.hash);
      if (!reference) throw new Error("The demo did not return a payment receipt.");
      onPayment(reference);
    } catch (error) {
      setProblem(error instanceof Error && error.name !== "TimeoutError" ? error.message : "The demo took too long to respond. Check availability before trying again.");
    } finally {
      setSending(false);
    }
  }

  const inactive = availability?.available === false;
  return (
    <section className={styles.panel} aria-labelledby="refill-demo-title">
      <h2 id="refill-demo-title">Send a test payment</h2>
      <p className={styles.muted}>Pay {formatDemoUsd(DEMO_PAYMENT)} DemoUSD from a funded example wallet and watch it refill from its reserve.</p>
      <dl className={styles.demoRule}>
        <div><dt>Minimum balance</dt><dd>{formatDemoUsd(DEMO_MINIMUM)} DemoUSD</dd></div>
        <div><dt>Refill target</dt><dd>{formatDemoUsd(DEMO_TARGET)} DemoUSD</dd></div>
      </dl>
      <button className={styles.primary} type="button" disabled={!availability?.available || sending || pending} onClick={send}>
        {sending ? "Sending payment…" : pending ? "Following your payment…" : "Try an 80 DemoUSD payment"}
      </button>
      <p className={styles.note}>No wallet needed. FillHedge pays the testnet fee.</p>
      <div aria-live="polite">
        {!configured && <p className={styles.notice}>The Wallet Refill contracts are awaiting deployment.</p>}
        {configured && !availability && !sending && !pending && <p className={styles.note}>Checking demo availability…</p>}
        {inactive && !sending && !pending && <p className={styles.notice}>{availability.reason}</p>}
        {problem && <p className={styles.notice} role="alert">{problem}</p>}
      </div>
      <div className={styles.inlineLinks}>
        {inactive && !pending && <button className={styles.quietButton} type="button" onClick={() => refresh((value) => value + 1)}>Check availability</button>}
        {onPrevious && !sending && !pending && <button className={styles.quietButton} type="button" onClick={onPrevious}>View a verified past payment</button>}
      </div>
    </section>
  );
}
