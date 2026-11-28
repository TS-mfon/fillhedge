"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import type { Address, EIP1193Provider, Hash } from "viem";
import type { Deployment } from "../../lib/demo-deployment";
import { explorers, shortAddress } from "../../lib/demo-model";
import type { MakerDeployment } from "../../lib/maker-deployment";
import {
  buyMakerQuote, changeMakerReserve, claimMakerReserve, makerDeskAction, publishMakerQuote,
  readMakerDemoEthClaim, readMakerQuote, readMakerReserve, type MakerProgress,
} from "../../lib/maker-wallet";
import { baseChain, claimDemoUsd, injectedProvider, readWalletBalances, unichainChain, waitForSuccess, walletError, type WalletChain } from "../../lib/wallet";
import { useBalance } from "../components/balances";
import { ProofTrail } from "../components/proof-trail";
import { useReceiptLookup } from "../components/use-proof";
import { useWallet } from "../components/use-wallet";
import { BuyQuote, QuoteEditor, ReserveEditor } from "./maker-forms";
import styles from "./maker.module.css";

type Status = { message: string; error?: boolean; link?: string };
type WalletAction = (provider: EIP1193Provider, account: Address, report: MakerProgress) => Promise<Hash | void>;

export function MakerDesk({ legacy, deployment, requestedMaker, initialHash }: {
  legacy: Deployment;
  deployment: MakerDeployment;
  requestedMaker: Address | null;
  initialHash: Hash | null;
}) {
  const wallet = useWallet(true);
  const { account } = wallet;
  const maker = requestedMaker ?? account;
  const ownerView = !requestedMaker;
  const selfTest = Boolean(maker && account && maker.toLowerCase() === account.toLowerCase());
  const [refresh, setRefresh] = useState(0);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const lookup = useReceiptLookup(initialHash, true);
  const reads = useMemo(() => ({
    quote: maker ? () => readMakerQuote(maker, deployment.base.desk, legacy.base.demoEth) : null,
    balance: account ? () => readWalletBalances(account, legacy.base) : null,
    faucet: account && ownerView ? () => readMakerDemoEthClaim(account, deployment.base.desk, legacy.base.demoEth) : null,
    reserve: account && ownerView ? () => readMakerReserve(account, deployment.unichain.vault, legacy.unichain.demoUsd) : null,
  }), [account, maker, ownerView, deployment, legacy]);
  const originHash = lookup.proof?.origin?.hash ?? null;
  const callbackHash = lookup.proof?.callback?.hash ?? null;
  const quote = useBalance(reads.quote, refresh, originHash, true);
  const balance = useBalance(reads.balance, refresh, originHash, true);
  const faucet = useBalance(reads.faucet, refresh, null, true);
  const reserve = useBalance(reads.reserve, refresh, callbackHash, true);
  const baseValues = balance?.status === "ready" ? balance.values : null;
  const reserveValues = reserve?.status === "ready" ? reserve.values : null;
  const currentQuote = quote?.status === "ready" ? quote.values : null;

  function reload() {
    setRefresh((value) => value + 1);
  }

  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setStatus(null);
    try {
      await action();
    } catch (error) {
      setStatus((current) => ({ message: walletError(error), error: true, link: current?.link }));
    } finally {
      reload();
      locked.current = false;
      setBusy(false);
    }
  }

  function transact(chain: WalletChain, success: string, action: WalletAction) {
    void run(async () => {
      const provider = injectedProvider();
      if (!provider || !account) throw new Error("Connect your wallet again.");
      const explorer = chain.id === baseChain.id ? explorers.base : explorers.unichain;
      const report: MakerProgress = (message, hash) => setStatus({ message, link: hash ? explorer + "/tx/" + hash : undefined });
      const hash = await action(provider, account, report);
      report(success, hash ?? undefined);
    });
  }

  function gate(chain: WalletChain, gas: bigint | undefined, failed: boolean) {
    if (!account) return <p className="action-hint">Connect a wallet to submit a fill.</p>;
    if (wallet.chainId !== chain.id) return (
      <button className="secondary-button" type="button" disabled={busy} onClick={() => void run(() => wallet.switchNetwork(chain))}>
        Switch to {chain.name}
      </button>
    );
    if (failed) return <button className="secondary-button" type="button" onClick={reload}>Retry balance read</button>;
    if (gas === undefined) return <p className="action-hint">Reading {chain.name} balance…</p>;
    if (gas === 0n) return <p className="action-hint">Fund your wallet with {chain.name} ETH for gas.</p>;
    return null;
  }

  const baseGate = gate(baseChain, baseValues?.gas, balance?.status === "error");
  const uniGate = gate(unichainChain, reserveValues?.gas, reserve?.status === "error");
  const buyerHref = account ? "/maker?maker=" + account : "";

  async function copyQuote() {
    try {
      await navigator.clipboard.writeText(new URL(buyerHref, window.location.origin).href);
      setStatus({ message: "Quote link copied." });
    } catch {
      setStatus({ message: "Open the buyer link and copy its address.", error: true });
    }
  }

  return (
    <>
      <div className={styles.toolbar}>
        {account ? <p>Wallet <strong title={account}>{shortAddress(account)}</strong><span>{wallet.chainId === baseChain.id ? baseChain.name : wallet.chainId === unichainChain.id ? unichainChain.name : "Switch to a testnet"}</span></p> : (
          <button className="primary-button" type="button" disabled={busy} onClick={() => void run(wallet.connect)}>Connect wallet</button>
        )}
        {account ? <button className="text-button" type="button" disabled={busy} onClick={reload}>Refresh balances and quote</button> : <Link className="text-button" href="/app">Open sponsored demo</Link>}
      </div>
      {status ? (
        <p className={`action-feedback ${status.error ? "error" : ""} ${styles.status}`} role={status.error ? "alert" : "status"}>
          {status.message}{status.link ? <> <a href={status.link} target="_blank" rel="noreferrer">View transaction ↗</a></> : null}
        </p>
      ) : null}
      {ownerView && !account ? (
        <div className="desk-panel">
          <div className="panel-heading"><h2>Publish a quote and set its trigger</h2></div>
          <p>Use Base Sepolia to claim demo inventory and publish your rules. Use Unichain Sepolia to fund the reserve that pays for your buybacks.</p>
        </div>
      ) : null}
      {ownerView && account ? (
        <div className={styles.grid}>
          {currentQuote ? <QuoteEditor key={account + "/" + currentQuote.quote.revision} quote={currentQuote.quote} available={baseValues?.eth}
            busy={busy} gate={baseGate} faucet={faucet?.status === "ready" ? faucet.values : undefined}
            onClaim={() => transact(baseChain, "DemoETH claimed.", (provider, buyer, report) => makerDeskAction(provider, buyer, deployment.base.desk, "claimDemoEth", report))}
            onPublish={(rules) => transact(baseChain, "Quote rules saved on Base Sepolia.", (provider, owner, report) => publishMakerQuote(provider, owner, deployment.base.desk, legacy.base.demoEth, rules, report, currentQuote.quote))}
            onCancel={() => transact(baseChain, "Quote cancelled on Base Sepolia.", (provider, owner, report) => makerDeskAction(provider, owner, deployment.base.desk, "cancelQuote", report))}
          /> : <Reading title="Quote rules" retry={reload} failed={quote?.status === "error"} />}
          <div className={styles.stack}>
            {reserveValues ? <ReserveEditor key={account} values={reserveValues} busy={busy} gate={uniGate}
              onClaim={() => transact(unichainChain, "DemoUSD credited to your Unichain reserve.", (provider, owner, report) => claimMakerReserve(provider, owner, deployment.unichain.vault, report))}
              onChange={(action, amount) => transact(unichainChain, action === "deposit" ? "DemoUSD deposited." : "DemoUSD withdrawn.", (provider, owner, report) => changeMakerReserve(provider, owner, deployment.unichain.vault, legacy.unichain.demoUsd, action, amount, report))}
            /> : <Reading title="Hedge reserve" retry={reload} failed={reserve?.status === "error"} />}
            {currentQuote && currentQuote.buyable > 0n ? (
              <section className="desk-panel">
                <div className="panel-heading"><h2>Share your quote</h2><p>A buyer can fill your available inventory on Base Sepolia.</p></div>
                <div className={styles.actions}>
                  <button className="secondary-button" type="button" onClick={() => void copyQuote()}>Copy buyer link</button>
                  <Link className="text-button" href={buyerHref}>Open buyer view ↗</Link>
                </div>
              </section>
            ) : null}
          </div>
        </div>
      ) : null}
      {maker && currentQuote ? <BuyQuote key={maker + "/" + currentQuote.quote.revision} maker={maker} quote={currentQuote.quote}
        buyable={currentQuote.buyable} selfTest={selfTest} busy={busy} gate={baseGate} usd={baseValues?.usd} claimedUsd={baseValues?.claimed}
        onClaim={() => transact(baseChain, "DemoUSD claimed on Base Sepolia.", async (provider, buyer, report) => {
          report("Confirm the DemoUSD claim in your wallet…");
          let claimHash: Hash | undefined;
          await claimDemoUsd(provider, buyer, legacy.base.desk, (hash) => {
            claimHash = hash;
            report("Waiting for the DemoUSD claim receipt…", hash);
          });
          return claimHash;
        })}
        onBuy={(amount) => transact(baseChain, "Base fill confirmed. Follow the result under Transaction proof.", async (provider, buyer, report) => {
          const hash = await buyMakerQuote(provider, buyer, deployment.base.desk, legacy.base.demoUsd, maker, currentQuote.quote, amount, report);
          lookup.track(hash);
          report("Waiting for the Base fill receipt…", hash);
          await waitForSuccess(hash, "The fill reverted. Refresh the quote and check its current terms.");
          return hash;
        })}
      /> : requestedMaker ? <Reading title="Maker quote" retry={reload} failed={quote?.status === "error"} /> : null}
      {lookup.hash ? <ProofTrail hash={lookup.hash} proof={lookup.proof} error={lookup.error} reload={lookup.reload} lookup={lookup.track} enabled invalidInitialHash={false} sharePath="/evidence" /> : null}
    </>
  );
}

function Reading({ title, retry, failed }: { title: string; retry: () => void; failed: boolean }) {
  return (
    <section className="desk-panel">
      <div className="panel-heading"><h2>{title}</h2></div>
      {failed ? <button className="secondary-button" type="button" onClick={retry}>Retry {title.toLowerCase()}</button> : <p className="action-hint" role="status">Reading from testnet…</p>}
    </section>
  );
}
