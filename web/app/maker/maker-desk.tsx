"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import type { Address, EIP1193Provider, Hash } from "viem";
import type { Deployment } from "../../lib/demo-deployment";
import { explorers, shortAddress } from "../../lib/demo-model";
import type { MakerDeployment } from "../../lib/maker-deployment";
import {
  changeMakerReserve, claimMakerReserve, makerDeskAction, publishMakerQuote,
  readMakerDemoEthClaim, readMakerQuote, readMakerReserve, type MakerProgress,
} from "../../lib/maker-wallet";
import { baseChain, injectedProvider, readWalletBalances, unichainChain, walletError, type WalletChain } from "../../lib/wallet";
import { useBalance } from "../components/balances";
import { useWallet } from "../components/use-wallet";
import { InventoryFunding, ReserveEditor } from "./maker-funding";
import { ListingEditor, ListingStatus } from "./maker-listing";
import { listingHref as buyerListingHref } from "../marketplace/listing-model";
import { demoEthClaimState } from "./maker-presentation";
import styles from "./maker.module.css";

type Status = { message: string; kind: "progress" | "success" | "error"; link?: string };
type WalletAction = (provider: EIP1193Provider, account: Address, report: MakerProgress) => Promise<Hash>;

function actionError(error: unknown, chain?: WalletChain) {
  const message = walletError(error);
  if (chain && /insufficient funds|total cost.*balance|transaction cost.*balance/i.test(message)) {
    return "Your wallet needs more " + chain.name + " ETH to pay the network fee.";
  }
  return message.replace("or use Sponsored mode.", "or try the demo without a wallet.");
}

export function MakerDesk({ legacy, deployment }: { legacy: Deployment; deployment: MakerDeployment }) {
  const wallet = useWallet(true);
  const { account } = wallet;
  const [refresh, setRefresh] = useState(0);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Address | null>(null);
  const [clipboard, setClipboard] = useState<{ account: Address; message: string } | null>(null);
  const locked = useRef(false);
  const reads = useMemo(() => ({
    quote: account ? () => readMakerQuote(account, deployment.base.desk, legacy.base.demoEth) : null,
    balance: account ? () => readWalletBalances(account, legacy.base) : null,
    faucet: account ? () => readMakerDemoEthClaim(account, deployment.base.desk, legacy.base.demoEth) : null,
    reserve: account ? () => readMakerReserve(account, deployment.unichain.vault, legacy.unichain.demoUsd) : null,
  }), [account, deployment, legacy]);
  const quote = useBalance(reads.quote, refresh, null, true);
  const balance = useBalance(reads.balance, refresh, null);
  const faucet = useBalance(reads.faucet, refresh, null);
  const reserve = useBalance(reads.reserve, refresh, null);
  const baseValues = balance?.status === "ready" ? balance.values : null;
  const reserveValues = reserve?.status === "ready" ? reserve.values : null;
  const currentListing = quote?.status === "ready" ? quote.values : null;
  const claimState = demoEthClaimState({ connected: Boolean(account), onBase: wallet.chainId === baseChain.id, wallet: balance, faucet });
  const listingHref = account ? buyerListingHref(account) : "";
  const hasListing = Boolean(currentListing && currentListing.quote.inventory > 0n);
  const editing = Boolean(account && editingAccount?.toLowerCase() === account.toLowerCase());

  function reload() {
    setRefresh((value) => value + 1);
  }

  async function run(message: string, action: () => Promise<void>, chain?: WalletChain) {
    if (locked.current) return;
    const previousStatus = status;
    locked.current = true;
    setBusy(true);
    setStatus({ message, kind: "progress" });
    try {
      await action();
      if (!chain) setStatus(previousStatus);
    } catch (error) {
      setStatus((current) => ({ message: actionError(error, chain), kind: "error", link: current?.link }));
    } finally {
      reload();
      locked.current = false;
      setBusy(false);
    }
  }

  function transact(chain: WalletChain, success: string, action: WalletAction, onSuccess?: () => void) {
    void run("Opening your wallet…", async () => {
      const provider = injectedProvider();
      if (!provider || !account) throw new Error("Connect your wallet again.");
      const explorer = chain.id === baseChain.id ? explorers.base : explorers.unichain;
      const report: MakerProgress = (message, hash) => setStatus({ message, kind: "progress", link: hash ? explorer + "/tx/" + hash : undefined });
      const hash = await action(provider, account, report);
      setStatus({ message: success, kind: "success", link: explorer + "/tx/" + hash });
      onSuccess?.();
    }, chain);
  }

  function connect() {
    void run("Opening your wallet…", wallet.connect);
  }

  function switchTo(chain: WalletChain) {
    void run("Confirm the network switch in your wallet…", () => wallet.switchNetwork(chain));
  }

  function gate(chain: WalletChain, gas: bigint | undefined, failed: boolean) {
    if (!account) return <p className={styles.detail}>Connect your wallet to see your funds.</p>;
    if (wallet.chainId !== chain.id) return (
      <div className={styles.fundingAction}>
        <button className="secondary-button" type="button" disabled={busy} onClick={() => switchTo(chain)}>Switch to {chain.name}</button>
      </div>
    );
    if (failed) return (
      <div className={styles.fundingAction}>
        <p>We couldn’t check your balance on {chain.name}.</p>
        <button className="secondary-button" type="button" disabled={busy} onClick={reload}>Retry balance check</button>
      </div>
    );
    if (gas === undefined) return <p className={styles.detail} role="status">Checking your {chain.name} balance…</p>;
    if (gas === 0n) return <p className={styles.detail}>Your wallet needs {chain.name} ETH to pay the network fee.</p>;
    return null;
  }

  const baseGate = gate(baseChain, baseValues?.gas, balance?.status === "error");
  const uniGate = gate(unichainChain, reserveValues?.gas, reserve?.status === "error");

  async function copyListing() {
    if (!account) return;
    try {
      await navigator.clipboard.writeText(new URL(listingHref, window.location.origin).href);
      setClipboard({ account, message: "Listing link copied." });
    } catch {
      setClipboard({ account, message: "Open the listing and copy the link from the address bar." });
    }
  }

  function editListing() {
    setEditingAccount(account);
    requestAnimationFrame(() => document.getElementById("maker-quote-title")?.focus());
  }

  function closeEditor() {
    setEditingAccount(null);
    requestAnimationFrame(() => document.getElementById("maker-listing-title")?.focus());
  }

  return (
    <>
      <div className={styles.toolbar}>
        {account ? (
          <p>Wallet <strong title={account}>{shortAddress(account)}</strong><span>{wallet.chainId === baseChain.id ? baseChain.name : wallet.chainId === unichainChain.id ? unichainChain.name : "Switch to a testnet"}</span></p>
        ) : <button className="primary-button" type="button" disabled={busy} onClick={connect}>Connect wallet</button>}
        {account ? <button className="text-button" type="button" disabled={busy} onClick={reload}>Refresh balances and listing</button> : <Link className="fh-link-secondary" href="/app">Try the demo</Link>}
      </div>
      {status ? (
        <p className={styles.status} data-state={status.kind} role={status.kind === "error" ? "alert" : "status"}>
          {status.message}
          {status.link ? <a href={status.link} target="_blank" rel="noreferrer">View transaction <span aria-hidden="true">↗</span></a> : null}
        </p>
      ) : null}
      <div className={styles.grid}>
        <div className={styles.stack}>
          <InventoryFunding state={claimState} faucet={faucet} inventory={baseValues?.eth} busy={busy}
            onSwitch={() => switchTo(baseChain)} onRetry={reload}
            onClaim={() => transact(baseChain, "Your DemoETH claim confirmed. Check your Base inventory.", (provider, owner, report) => makerDeskAction(provider, owner, deployment.base.desk, "claimDemoEth", report))}
          />
          {currentListing && account ? (
            <>
              {hasListing ? <ListingStatus quote={currentListing.quote} buyable={currentListing.buyable} reserve={reserveValues?.reserve}
                href={listingHref} busy={busy} gate={baseGate} onCopy={() => void copyListing()} onEdit={editListing}
                copyMessage={clipboard?.account === account ? clipboard.message : undefined}
                onClose={() => transact(baseChain, "Listing closed on Base Sepolia.", (provider, owner, report) => makerDeskAction(provider, owner, deployment.base.desk, "cancelQuote", report), closeEditor)}
              /> : null}
              {editing || !hasListing ? <ListingEditor key={account + "/" + currentListing.quote.revision} quote={currentListing.quote} available={baseValues?.eth}
                busy={busy} gate={baseGate} onCloseEditor={hasListing ? closeEditor : undefined}
                onPublish={(rules, expected) => transact(baseChain, "Your listing was published on Base Sepolia.", (provider, owner, report) => publishMakerQuote(provider, owner, deployment.base.desk, legacy.base.demoEth, rules, report, expected), closeEditor)}
              /> : null}
            </>
          ) : <ListingPlaceholder connected={Boolean(account)} failed={quote?.status === "error"} busy={busy} retry={reload} />}
        </div>
        <div className={styles.stack}>
          <ReserveEditor key={account} values={reserveValues} busy={busy} gate={uniGate}
            onClaim={() => transact(unichainChain, "DemoUSD was added to your Unichain reserve.", (provider, owner, report) => claimMakerReserve(provider, owner, deployment.unichain.vault, report))}
            onChange={(action, amount) => transact(unichainChain, action === "deposit" ? "DemoUSD was deposited to your reserve." : "DemoUSD was returned to your wallet.", (provider, owner, report) => changeMakerReserve(provider, owner, deployment.unichain.vault, legacy.unichain.demoUsd, action, amount, report))}
          />
          <section className="desk-panel" aria-labelledby="maker-activity-title">
            <div className="panel-heading">
              <h2 id="maker-activity-title">Check a sale</h2>
              <p>Ask your buyer to share their transaction link. Use it to see what sold and whether the buyback went through.</p>
            </div>
            <div className={styles.actions}><Link className="fh-link-secondary" href="/activity">Open activity</Link></div>
          </section>
        </div>
      </div>
    </>
  );
}

function ListingPlaceholder({ connected, failed, busy, retry }: { connected: boolean; failed: boolean; busy: boolean; retry: () => void }) {
  return (
    <section className="desk-panel" aria-labelledby="listing-placeholder-title">
      <div className="panel-heading"><h2 id="listing-placeholder-title">Your listing</h2></div>
      {!connected ? <p className={styles.detail}>Connect your wallet to list DemoETH and set your buyback limits.</p> : failed ? (
        <div className={styles.fundingAction}>
          <p>We couldn’t read your listing from Base Sepolia.</p>
          <button className="secondary-button" type="button" disabled={busy} onClick={retry}>Retry listing check</button>
        </div>
      ) : <p className={styles.detail} role="status">Checking your Base Sepolia listing…</p>}
    </section>
  );
}
