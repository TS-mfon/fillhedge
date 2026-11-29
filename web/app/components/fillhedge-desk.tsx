"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Hash } from "viem";
import { fetchJson } from "../../lib/client-request";
import type { Deployment } from "../../lib/demo-deployment";
import {
  displayUnits, ETH_DECIMALS, explorers, quoteScenarios, readTransactionHash,
  SALE_AMOUNT, SALE_PROCEEDS, shortAddress, USD_DECIMALS, type Scenario,
} from "../../lib/demo-model";
import { demoScenarios } from "../../lib/receipt-presentation";
import {
  baseChain, claimDemoUsd, fillFromWallet, injectedProvider, readBaseBalances, readVaultReserve, readWalletBalances, walletError,
} from "../../lib/wallet";
import { BalancePanel, useBalance } from "./balances";
import { ProofTrail } from "./proof-trail";
import { responseError, useReceiptLookup } from "./use-proof";
import { useWallet } from "./use-wallet";

type Mode = "sponsored" | "wallet";
type SponsorStatus = "checking" | "ready" | "unavailable" | "error";
type ActionNotice = { kind: "error" | "success"; message: string };
type EntryAction = { label: string; perform?: () => Promise<void>; note?: string };

export function FillHedgeDesk({ deployment, initialHash, invalidInitialHash }: {
  deployment: Deployment | null;
  initialHash: Hash | null;
  invalidInitialHash: boolean;
}) {
  const [scenario, setScenario] = useState<Scenario>(0);
  const [mode, setMode] = useState<Mode>("sponsored");
  const [progress, setProgress] = useState("");
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [claimHash, setClaimHash] = useState<Hash | null>(null);
  const [balanceRefresh, setBalanceRefresh] = useState(0);
  const transactionBusy = useRef(false);
  const { hash, proof, error: proofError, reload, track } = useReceiptLookup(initialHash, Boolean(deployment));
  const { status: sponsorStatus, retry: retrySponsor } = useSponsor(Boolean(deployment));
  const wallet = useWallet(Boolean(deployment) && mode === "wallet");

  const deskRead = useMemo(() => deployment ? () => readBaseBalances(deployment.base.desk, deployment.base) : null, [deployment]);
  const vaultRead = useMemo(() => deployment ? () => readVaultReserve(deployment.unichain) : null, [deployment]);
  const { account } = wallet;
  const walletRead = useMemo(() => deployment && account ? () => readWalletBalances(account, deployment.base) : null, [deployment, account]);

  const desk = useBalance(deskRead, balanceRefresh, proof?.origin?.hash ?? null);
  const vault = useBalance(vaultRead, balanceRefresh, proof?.callback?.hash ?? null);
  const walletBalance = useBalance(walletRead, balanceRefresh, proof?.origin?.hash ?? null);
  const walletValues = walletBalance?.status === "ready" ? walletBalance.values : null;
  const cap = quoteScenarios[scenario].cap;

  async function sponsoredFill() {
    setProgress("Submitting the test sale…");
    const response = await fetch("/api/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scenario }),
    });
    const data: unknown = await response.json();
    if (!response.ok) throw new Error(responseError(data, "We couldn’t submit the test sale. Try again or use your wallet."));
    const transaction = data && typeof data === "object" && "hash" in data ? readTransactionHash(data.hash) : null;
    if (!transaction) throw new Error("We couldn’t read the transaction reference.");
    track(transaction);
    setNotice({ kind: "success", message: "Test sale submitted. Follow its confirmation in the tracker." });
  }

  async function claim() {
    const provider = injectedProvider();
    if (!provider || !wallet.account || !deployment) throw new Error("Reconnect your wallet to get DemoUSD.");
    setClaimHash(null);
    setProgress("Confirm the DemoUSD claim in your wallet…");
    await claimDemoUsd(provider, wallet.account, deployment.base.desk, (transaction) => {
      setClaimHash(transaction);
      setProgress("Waiting for your DemoUSD…");
    });
    setBalanceRefresh((value) => value + 1);
    setNotice({ kind: "success", message: "5,000 DemoUSD is ready to use on Base Sepolia." });
  }

  async function walletFill() {
    const provider = injectedProvider();
    if (!provider || !wallet.account || !deployment) throw new Error("Reconnect your wallet to buy DemoETH.");
    setProgress("Checking DemoUSD approval…");
    const transaction = await fillFromWallet(provider, wallet.account, deployment.base, scenario, setProgress);
    track(transaction);
    setNotice({ kind: "success", message: "Purchase submitted. Follow its confirmation in the tracker." });
  }

  function resolveAction(): EntryAction {
    if (!deployment) return { label: "Demo opening soon", note: "You can review the examples now." };
    if (mode === "sponsored") {
      if (sponsorStatus === "checking") return { label: "Checking demo availability…" };
      if (sponsorStatus === "error") return { label: "Check demo availability again", perform: async () => retrySponsor(), note: "We couldn’t check whether the gas-free demo is available." };
      if (sponsorStatus === "unavailable") return { label: "Gas-free demo unavailable", note: "Choose Use my wallet to try the same example." };
      return { label: "Try the example", perform: sponsoredFill };
    }
    if (!wallet.account) return { label: "Connect wallet", perform: wallet.connect };
    if (wallet.chainId !== baseChain.id) return { label: "Switch to Base Sepolia", perform: wallet.switchNetwork };
    if (!walletValues) {
      return walletBalance?.status === "error"
        ? { label: "Retry wallet balance", perform: async () => setBalanceRefresh((value) => value + 1), note: "Couldn’t load your wallet balances." }
        : { label: "Reading wallet balances…" };
    }
    if (walletValues.gas === 0n) return { label: "Wallet needs Base Sepolia ETH", note: "Add Base Sepolia ETH to your wallet to pay for gas." };
    if (walletValues.usd >= SALE_PROCEEDS) return { label: "Buy 1 DemoETH", perform: walletFill, note: "Approve DemoUSD if prompted, then confirm the purchase." };
    if (walletValues.claimed) return { label: "Wallet needs DemoUSD", note: "This wallet already claimed DemoUSD. Add 2,050 DemoUSD or use the gas-free example." };
    return { label: "Claim 5,000 DemoUSD", perform: claim, note: "Each wallet can claim test funds once." };
  }

  const action = resolveAction();

  async function startAction() {
    if (transactionBusy.current || !action.perform) return;
    transactionBusy.current = true;
    setProgress(action.label);
    setNotice(null);
    try {
      await action.perform();
    } catch (error) {
      setNotice({ kind: "error", message: walletError(error) });
    } finally {
      transactionBusy.current = false;
      setProgress("");
    }
  }

  function changeMode(value: Mode) {
    setMode(value);
    setNotice(null);
  }

  return (
    <>
      <div className="desk-grid">
        <section className="desk-panel quote-panel" aria-labelledby="quote-title">
          <div className="panel-heading">
            <h2 id="quote-title">1. SIMULATE A BUYER FILL</h2>
            <p>Trigger a test sale of 1 DemoETH on Base to watch the automated buyback.</p>
          </div>

          <fieldset className="scenario-field" disabled={Boolean(progress)}>
            <legend>Choose an example</legend>
            <div className="scenario-options">
              {quoteScenarios.map((option) => (
                <label className="scenario-option" key={option.id}>
                  <input type="radio" name="scenario" value={option.id} checked={scenario === option.id} onChange={() => setScenario(option.id)} />
                  <span className="scenario-option-body">
                    <span className="radio-mark" aria-hidden="true" />
                    <span><strong>{demoScenarios[option.id].title}</strong><small>{displayUnits(option.cap, USD_DECIMALS)} DemoUSD cap · {demoScenarios[option.id].expectation}</small></span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <dl className="quote-ticket" aria-label="Test sale terms">
            <div><dt>Sold on Base</dt><dd>{displayUnits(SALE_AMOUNT, ETH_DECIMALS)} <span>DemoETH</span></dd></div>
            <div><dt>Revenue on Base</dt><dd>{displayUnits(SALE_PROCEEDS, USD_DECIMALS)} <span>DemoUSD</span></dd></div>
            <div><dt>Max Buyback Cost</dt><dd>{displayUnits(cap, USD_DECIMALS)} <span>DemoUSD</span></dd></div>
          </dl>

          <fieldset className="entry-field" disabled={Boolean(progress)}>
            <legend>Who plays the buyer?</legend>
            <div className="entry-options">
              <label><input type="radio" name="entry-mode" checked={mode === "sponsored"} onChange={() => changeMode("sponsored")} /><span>We pay the gas</span></label>
              <label><input type="radio" name="entry-mode" checked={mode === "wallet"} onChange={() => changeMode("wallet")} /><span>Use my wallet</span></label>
            </div>
          </fieldset>
          <p className="action-hint">
            {mode === "sponsored" ? "Funded test accounts play the maker and buyer. We cover the fees for the real testnet transactions."
              : "Your wallet buys from the demo maker. You’ll need Base Sepolia ETH for transaction fees."}
          </p>

          {wallet.account ? (
            <p className="wallet-state">
              <span title={wallet.account}>{shortAddress(wallet.account)}</span>
              {walletValues ? <span>{displayUnits(walletValues.usd, USD_DECIMALS)} DemoUSD</span> : null}
            </p>
          ) : null}

          <div className="entry-action">
            <button className={mode === "sponsored" ? "primary-button" : "secondary-button"} type="button" aria-disabled={!action.perform || Boolean(progress)} onClick={() => void startAction()}>
              {progress || action.label}
            </button>
            {progress ? <p className="sr-only" role="status">{progress}</p> : notice ? (
              <p className={`action-feedback ${notice?.kind ?? ""}`} role={notice?.kind === "error" ? "alert" : "status"}>
                {notice.message}
              </p>
            ) : action.note ? <p className="action-hint">{action.note}</p> : null}
            {claimHash && progress ? <a className="receipt-shortcut" href={`${explorers.base}/tx/${claimHash}`} target="_blank" rel="noreferrer">View DemoUSD claim</a> : null}
            {hash && deployment ? <a className="receipt-shortcut" href="#proof-title">See what happened</a> : null}
          </div>
        </section>

        <ProofTrail hash={hash} proof={proof} enabled={Boolean(deployment)} error={proofError} lookup={track} reload={reload} invalidInitialHash={invalidInitialHash} demo />
      </div>
      <details className="lookup demo-balances">
        <summary>View test account balances</summary>
        <BalancePanel deployment={deployment} desk={desk} vault={vault} account={wallet.account} wallet={walletBalance} refresh={() => setBalanceRefresh((value) => value + 1)} />
      </details>
    </>
  );
}

function useSponsor(enabled: boolean) {
  const [status, setStatus] = useState<SponsorStatus>("checking");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const { ok, body: data } = await fetchJson("/api/demo", controller.signal);
        if (!ok || !data || typeof data !== "object" || !("available" in data) || typeof data.available !== "boolean") {
          throw new Error("Sponsor status response was invalid.");
        }
        if (!controller.signal.aborted) setStatus(data.available ? "ready" : "unavailable");
      } catch {
        if (!controller.signal.aborted) setStatus("error");
      }
    })();
    return () => controller.abort();
  }, [enabled, refresh]);

  return { status, retry: () => { setStatus("checking"); setRefresh((value) => value + 1); } };
}
