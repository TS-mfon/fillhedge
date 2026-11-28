"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Hash } from "viem";
import { fetchJson } from "../../lib/client-request";
import type { Deployment } from "../../lib/demo-deployment";
import {
  displayUnits, ETH_DECIMALS, explorers, quoteScenarios, readTransactionHash,
  SALE_AMOUNT, SALE_PROCEEDS, shortAddress, USD_DECIMALS, type Scenario,
} from "../../lib/demo-model";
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
    setProgress("Submitting the sponsored fill…");
    const response = await fetch("/api/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scenario }),
    });
    const data: unknown = await response.json();
    if (!response.ok) throw new Error(responseError(data, "The sponsor could not submit the fill."));
    const transaction = data && typeof data === "object" && "hash" in data ? readTransactionHash(data.hash) : null;
    if (!transaction) throw new Error("The sponsor returned an invalid transaction hash.");
    track(transaction);
    setNotice({ kind: "success", message: "Sponsored fill submitted on Base Sepolia." });
  }

  async function claim() {
    const provider = injectedProvider();
    if (!provider || !wallet.account || !deployment) throw new Error("Reconnect your wallet to get DemoUSD.");
    setClaimHash(null);
    setProgress("Confirm the DemoUSD claim in your wallet…");
    await claimDemoUsd(provider, wallet.account, deployment.base.desk, (transaction) => {
      setClaimHash(transaction);
      setProgress("Waiting for the DemoUSD claim receipt…");
    });
    setBalanceRefresh((value) => value + 1);
    setNotice({ kind: "success", message: "DemoUSD claimed on Base Sepolia." });
  }

  async function walletFill() {
    const provider = injectedProvider();
    if (!provider || !wallet.account || !deployment) throw new Error("Reconnect your wallet to fill the quote.");
    setProgress("Checking DemoUSD approval…");
    const transaction = await fillFromWallet(provider, wallet.account, deployment.base, scenario, setProgress);
    track(transaction);
    setNotice({ kind: "success", message: "Wallet fill submitted on Base Sepolia." });
  }

  function resolveAction(): EntryAction {
    if (!deployment) return { label: "Waiting for deployment", note: "Preview quote terms until testnet contracts are available." };
    if (mode === "sponsored") {
      if (sponsorStatus === "checking") return { label: "Checking sponsor…" };
      if (sponsorStatus === "error") return { label: "Check sponsor again", perform: async () => retrySponsor(), note: "Couldn’t check the sponsor’s status." };
      if (sponsorStatus === "unavailable") return { label: "Sponsor unavailable", note: "Choose connected wallet to submit your own fill." };
      return { label: "Run sponsored hedge", perform: sponsoredFill, note: "The sponsor provides DemoUSD and pays the Base gas fee." };
    }
    if (!wallet.account) return { label: "Connect wallet", perform: wallet.connect, note: "Use an Ethereum wallet with Base Sepolia ETH for gas." };
    if (wallet.chainId !== baseChain.id) return { label: "Switch to Base Sepolia", perform: wallet.switchNetwork };
    if (!walletValues) {
      return walletBalance?.status === "error"
        ? { label: "Retry wallet balance", perform: async () => setBalanceRefresh((value) => value + 1), note: "Couldn’t load your wallet balances." }
        : { label: "Reading wallet balances…" };
    }
    if (walletValues.gas === 0n) return { label: "Wallet needs Base Sepolia ETH", note: "Add Base Sepolia ETH to your wallet to pay for gas." };
    if (walletValues.usd >= SALE_PROCEEDS) return { label: "Fill quote", perform: walletFill, note: "Approve DemoUSD if prompted, then confirm the fill." };
    if (walletValues.claimed) return { label: "Wallet needs DemoUSD", note: "This address already claimed DemoUSD. Add 2,050 DemoUSD or choose sponsored mode." };
    return { label: "Get 5,000 DemoUSD", perform: claim, note: "Claim DemoUSD once per wallet for the demo quote." };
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
            <h2 id="quote-title">Run a hedge</h2>
            <p>Choose the most the vault can pay to buy back 1 DemoETH.</p>
          </div>

          <fieldset className="scenario-field" disabled={Boolean(progress)}>
            <legend>Scenario</legend>
            <div className="scenario-options">
              {quoteScenarios.map((option) => (
                <label className="scenario-option" key={option.id}>
                  <input type="radio" name="scenario" value={option.id} checked={scenario === option.id} onChange={() => setScenario(option.id)} />
                  <span className="scenario-option-body">
                    <span className="radio-mark" aria-hidden="true" />
                    <span><strong>{option.title}</strong><small>{displayUnits(option.cap, USD_DECIMALS)} DemoUSD cap</small></span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <dl className="quote-ticket" aria-label={deployment ? "Quote terms" : "Preview quote terms"}>
            <div><dt>Quote size</dt><dd>{displayUnits(SALE_AMOUNT, ETH_DECIMALS)} <span>DemoETH</span></dd></div>
            <div><dt>Sale proceeds</dt><dd>{displayUnits(SALE_PROCEEDS, USD_DECIMALS)} <span>DemoUSD</span></dd></div>
            <div><dt>Hedge cap</dt><dd>{displayUnits(cap, USD_DECIMALS)} <span>DemoUSD</span></dd></div>
          </dl>
          <p className="quote-context">The pool’s target starting price is 2,000 DemoUSD per DemoETH.</p>

          <fieldset className="entry-field" disabled={Boolean(progress)}>
            <legend>How to submit</legend>
            <div className="entry-options">
              <label><input type="radio" name="entry-mode" checked={mode === "sponsored"} onChange={() => changeMode("sponsored")} /><span>Sponsored</span></label>
              <label><input type="radio" name="entry-mode" checked={mode === "wallet"} onChange={() => changeMode("wallet")} /><span>Connected wallet</span></label>
            </div>
          </fieldset>

          {wallet.account ? (
            <p className="wallet-state">
              <a href={`${explorers.base}/address/${wallet.account}`} title={wallet.account} target="_blank" rel="noreferrer">{shortAddress(wallet.account)}</a>
              {walletValues ? <span>{displayUnits(walletValues.usd, USD_DECIMALS)} DemoUSD</span> : null}
            </p>
          ) : null}

          <div className="entry-action">
            <button className="primary-button" type="button" aria-disabled={!action.perform || Boolean(progress)} onClick={() => void startAction()}>
              {progress || action.label}
            </button>
            {progress ? <p className="sr-only" role="status">{progress}</p> : notice ? (
              <p className={`action-feedback ${notice?.kind ?? ""}`} role={notice?.kind === "error" ? "alert" : "status"}>
                {notice.message}
              </p>
            ) : action.note ? <p className="action-hint">{action.note}</p> : null}
            {claimHash && progress ? <a className="receipt-shortcut" href={`${explorers.base}/tx/${claimHash}`} target="_blank" rel="noreferrer">View DemoUSD claim</a> : null}
            {hash && deployment ? <a className="receipt-shortcut" href="#proof-title">View transaction proof</a> : null}
          </div>
        </section>

        <ProofTrail hash={hash} proof={proof} enabled={Boolean(deployment)} error={proofError} lookup={track} reload={reload} invalidInitialHash={invalidInitialHash} />
      </div>
      <BalancePanel deployment={deployment} desk={desk} vault={vault} account={wallet.account} wallet={walletBalance} refresh={() => setBalanceRefresh((value) => value + 1)} />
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
