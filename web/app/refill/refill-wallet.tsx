"use client";

import { useEffect, useState, type FormEvent } from "react";
import { erc20Abi, formatEther, isAddressEqual, type Address, type Hash } from "viem";
import { useWallet } from "../components/use-wallet";
import { fetchJson } from "../../lib/client-request";
import { FAUCET_AMOUNT, readRefillAddress, refillVaultAbi, type RefillDeployment, type RefillStatus } from "../../lib/refill-model";
import { baseChain, baseClient, injectedProvider, walletError, walletFor } from "../../lib/wallet";
import { formatDemoUsd, parseDemoUsd, refillRuleState, type PaymentReference } from "./refill-presentation";
import { responseMessage } from "./receipt";
import styles from "./refill.module.css";

type WalletProps = {
  deployment: RefillDeployment | null;
  onPayment: (reference: PaymentReference) => void;
};

export function RefillWallet({ deployment, onPayment }: WalletProps) {
  const { account, chainId, connect, switchNetwork } = useWallet(Boolean(deployment));
  const [setup, setSetup] = useState("");
  const [problem, setProblem] = useState("");

  async function connectOrSwitch(action: "connect" | "switch") {
    setSetup(action);
    setProblem("");
    try {
      if (!injectedProvider()) throw new Error("Open this page in a browser with an Ethereum wallet such as MetaMask or Rabby.");
      if (action === "connect") await connect();
      else await switchNetwork(baseChain);
    } catch (error) {
      setProblem(walletError(error));
    } finally {
      setSetup("");
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="refill-wallet-title">
      <div className={styles.panelHeading}>
        <h2 id="refill-wallet-title">Your refill rule</h2>
        {account && <a className={styles.account} href={`https://sepolia.basescan.org/address/${account}`} target="_blank" rel="noreferrer" title={account}>{account.slice(0, 6)}…{account.slice(-4)}</a>}
      </div>
      {!deployment ? <p className={styles.notice}>The Wallet Refill contracts are awaiting deployment.</p> : <>
        {!account ? <>
          <p className={styles.muted}>Connect an Ethereum wallet to get test funds and set your own minimum and target.</p>
          <button className={styles.primary} type="button" disabled={Boolean(setup)} onClick={() => void connectOrSwitch("connect")}>
            {setup ? "Connecting…" : "Connect wallet"}
          </button>
        </> : <>
          {chainId !== baseChain.id && (
            <div className={styles.networkPrompt}>
              <p>Switch to Base Sepolia to make changes.</p>
              <button className={styles.secondary} type="button" disabled={Boolean(setup)} onClick={() => void connectOrSwitch("switch")}>
                {setup ? "Switching…" : "Switch to Base Sepolia"}
              </button>
            </div>
          )}
          <WalletSettings key={account} account={account} deployment={deployment} onBase={chainId === baseChain.id} onPayment={onPayment} />
        </>}
      </>}
      {problem && <p className={styles.notice} role="alert">{problem}</p>}
    </section>
  );
}

const ruleLabels = {
  unset: "Set a minimum and target to get started.",
  paused: "Paused",
  activating: "Waiting for Reactive to start watching",
  active: "Active",
};

type GetSigner = () => ReturnType<typeof walletFor>;

async function confirmWalletTransaction(hash: Hash, failureMessage: string) {
  let replaced = false;
  const receipt = await baseClient.waitForTransactionReceipt({
    hash, timeout: 90_000,
    onReplaced: ({ reason }) => { replaced = reason !== "repriced"; },
  });
  if (replaced) throw new Error("This transaction was cancelled or replaced in your wallet.");
  if (receipt.status !== "success") throw new Error(failureMessage);
  return receipt.transactionHash;
}

function WalletSettings({ account, deployment, onBase, onPayment }: {
  account: Address;
  deployment: RefillDeployment;
  onBase: boolean;
  onPayment: WalletProps["onPayment"];
}) {
  const [position, setPosition] = useState<RefillStatus | null>(null);
  const [readProblem, setReadProblem] = useState("");
  const [revision, setRevision] = useState(0);
  const [activity, setActivity] = useState("");
  const [feedback, setFeedback] = useState("");
  const [problem, setProblem] = useState("");
  const [minimumDraft, setMinimumDraft] = useState<string | null>(null);
  const [targetDraft, setTargetDraft] = useState<string | null>(null);
  const { token, vault } = deployment.base;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    async function read() {
      let delay = 14_000;
      try {
        const response = await fetchJson(`/api/refill/status?wallet=${account}`, controller.signal, 18_000);
        if (!response.ok) throw new Error(responseMessage(response.body, "Wallet balances are temporarily unavailable."));
        const latest = response.body as RefillStatus;
        if (controller.signal.aborted) return;
        setPosition(latest);
        setReadProblem("");
        if (refillRuleState(latest.rule, latest.registration) === "activating") delay = 4_000;
      } catch (error) {
        if (controller.signal.aborted) return;
        setReadProblem(error instanceof Error ? error.message : "Wallet balances are temporarily unavailable.");
      }
      timer = setTimeout(read, delay);
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [account, revision]);

  function refresh() {
    setRevision((value) => value + 1);
  }

  async function run(label: string, write: (signer: GetSigner) => Promise<void>, done: string) {
    if (!onBase || activity) return;
    setFeedback("");
    setProblem("");
    const provider = injectedProvider();
    if (!provider) {
      setProblem("Your wallet is disconnected.");
      return;
    }
    setActivity(label);
    try {
      await write(() => walletFor(provider, account));
      setFeedback(done);
    } catch (error) {
      setProblem(walletError(error));
    } finally {
      setActivity("");
      refresh();
    }
  }

  const rule = position?.rule;
  const state = position ? refillRuleState(position.rule, position.registration) : "unset";
  const minimum = minimumDraft ?? (rule && rule.version !== "0" ? formatDemoUsd(rule.minimum, false) : "25");
  const target = targetDraft ?? (rule && rule.version !== "0" ? formatDemoUsd(rule.target, false) : "100");
  const needsGas = position?.nativeBalance === "0";
  const canWrite = Boolean(position && !readProblem && onBase && !needsGas && !activity);

  function validation(message: string) {
    setFeedback("");
    setProblem(message);
  }

  function claim() {
    void run("Confirm the test-funds claim in your wallet.", async (signer) => {
      const hash = await (await signer()).writeContract({ address: vault, abi: refillVaultAbi, functionName: "claimDemoUsd" });
      setActivity("Waiting for the claim to confirm on Base.");
      await confirmWalletTransaction(hash, "The test-funds claim reverted on Base Sepolia.");
    }, "250 DemoUSD arrived in your wallet.");
  }

  function configure(enable: boolean) {
    const low = enable ? parseDemoUsd(minimum.trim()) : rule ? BigInt(rule.minimum) : null;
    const high = enable ? parseDemoUsd(target.trim()) : rule ? BigInt(rule.target) : null;
    if (low === null || high === null || low === 0n || high < low) {
      validation("Enter a positive minimum and a target at least that high. DemoUSD supports six decimal places.");
      return;
    }
    void run(enable ? "Confirm the rule in your wallet." : "Confirm that you want to pause the rule.", async (signer) => {
      const hash = await (await signer()).writeContract({ address: vault, abi: refillVaultAbi, functionName: "configure", args: [low, high, enable] });
      setActivity("Waiting for Base to save your rule.");
      await confirmWalletTransaction(hash, "Base did not save the rule.");
    }, enable ? "Rule saved on Base. Wait for Active before sending a payment." : "Rule paused. Earlier callbacks can’t spend from this reserve.");
  }

  function updateReserve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!position || !canWrite) return;
    const data = new FormData(event.currentTarget);
    const deposit = !(event.nativeEvent instanceof SubmitEvent) || !(event.nativeEvent.submitter instanceof HTMLButtonElement) || event.nativeEvent.submitter.value !== "withdraw";
    const amount = parseDemoUsd(String(data.get("reserve") ?? "").trim());
    if (amount === null) return validation("Enter a positive amount with up to six decimal places.");
    if (deposit && amount > BigInt(position.balance)) return validation("Your wallet does not have that much DemoUSD available.");
    if (!deposit && amount > BigInt(position.reserve)) return validation("Enter an amount within your reserve balance.");

    void run(deposit ? "Preparing your reserve deposit." : "Confirm the withdrawal in your wallet.", async (signer) => {
      if (deposit) {
        const allowance = await baseClient.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [account, vault] });
        if (allowance < amount) {
          setActivity("Approve the deposit amount in your wallet.");
          const approval = await (await signer()).writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [vault, amount] });
          await confirmWalletTransaction(approval, "The token approval reverted on Base Sepolia.");
        }
        setActivity("Confirm the deposit in your wallet.");
      }
      const hash = await (await signer()).writeContract({
        address: vault, abi: refillVaultAbi, functionName: deposit ? "deposit" : "withdraw", args: [amount],
      });
      setActivity("Waiting for the reserve update to confirm.");
      await confirmWalletTransaction(hash, "The reserve update reverted on Base Sepolia.");
    }, deposit ? "Deposit confirmed. Funds are available for your rule." : "Withdrawal confirmed. Funds are back in your wallet.");
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!position || !canWrite || state !== "active") return;
    const data = new FormData(event.currentTarget);
    const recipient = readRefillAddress(String(data.get("recipient") ?? "").trim());
    const amount = parseDemoUsd(String(data.get("payment") ?? "").trim());
    if (!recipient || [account, vault, token].some((address) => isAddressEqual(address, recipient))) {
      return validation("Enter a different Base Sepolia wallet as the payment recipient.");
    }
    if (amount === null || amount > BigInt(position.balance)) return validation("Enter a positive payment amount within your DemoUSD balance.");
    void run("Confirm the payment in your wallet.", async (signer) => {
      const hash = await (await signer()).writeContract({ address: token, abi: erc20Abi, functionName: "transfer", args: [recipient, amount] });
      setActivity("Waiting for Base to confirm your payment.");
      const confirmedHash = await confirmWalletTransaction(hash, "The payment reverted on Base Sepolia.");
      onPayment({ hash: confirmedHash });
    }, "Payment confirmed. Follow the balance check under What happened.");
  }

  const faucetEmpty = position && BigInt(position.faucetBalance) < FAUCET_AMOUNT;
  return (
    <>
      <div className={styles.walletFeedback} role="status" aria-atomic="true">
        {activity || feedback}
      </div>
      {problem && <p className={styles.notice} role="alert">{problem}</p>}
      {readProblem && <p className={styles.notice} role="status">{readProblem} <button className={styles.quietButton} type="button" onClick={refresh}>Refresh balances</button></p>}
      {!position && !readProblem && <p className={styles.note} role="status">Reading your Base Sepolia balances…</p>}
      {position && (
        <>
          <dl className={styles.demoRule}>
            <div><dt>Spending wallet</dt><dd>{formatDemoUsd(position.balance)} DemoUSD</dd></div>
            <div><dt>Set aside in reserve</dt><dd>{formatDemoUsd(position.reserve)} DemoUSD</dd></div>
          </dl>
          <p className={styles.note}>Gas balance {formatEther(BigInt(position.nativeBalance))} Base Sepolia ETH</p>
          {needsGas && <p className={styles.notice}>Get <a href="https://docs.base.org/base-chain/tools/network-faucets" target="_blank" rel="noreferrer">Base Sepolia test ETH</a> to pay wallet transaction fees.</p>}
          {position.faucetClaimed ? <p className={styles.note}>This wallet has claimed its test funds.</p> :
            faucetEmpty ? <p className={styles.note}>The DemoUSD faucet is empty. The funded example uses a separate wallet.</p> :
              <button className={styles.secondary} type="button" disabled={!canWrite} onClick={claim}>Claim 250 DemoUSD</button>}
        </>
      )}
      <form className={styles.walletForm} onSubmit={(event) => { event.preventDefault(); if (canWrite) configure(true); }}>
        <div className={styles.panelHeading}><h3>Set your limits</h3><span className={styles.ruleState} data-active={state === "active"}>{state === "unset" ? "No rule yet" : ruleLabels[state]}</span></div>
        <p className={styles.note}>When a payment leaves you below the minimum, refill your wallet to the target.</p>
        <div className={styles.formColumns}>
          <label>Minimum (DemoUSD)<input value={minimum} onChange={(event) => setMinimumDraft(event.target.value)} inputMode="decimal" maxLength={85} required /></label>
          <label>Refill target (DemoUSD)<input value={target} onChange={(event) => setTargetDraft(event.target.value)} inputMode="decimal" maxLength={85} required /></label>
        </div>
        <div className={styles.formActions}>
          <button className={styles.primary} type="submit" disabled={!canWrite}>{rule?.enabled ? "Save changes" : "Save and enable rule"}</button>
          {rule?.enabled && <button className={styles.secondary} type="button" disabled={!canWrite} onClick={() => configure(false)}>Pause rule</button>}
        </div>
      </form>
      <form className={styles.walletForm} onSubmit={updateReserve}>
        <h3>Fund your reserve</h3>
        <p className={styles.note}>Set aside DemoUSD for refills. You can withdraw what’s left whenever you need it.</p>
        <label>Amount (DemoUSD)<input name="reserve" inputMode="decimal" maxLength={85} placeholder="150" required /></label>
        <div className={styles.formActions}>
          <button className={styles.secondary} type="submit" value="deposit" disabled={!canWrite}>Add to reserve</button>
          <button className={styles.secondary} type="submit" value="withdraw" disabled={!canWrite || position?.reserve === "0"}>Withdraw</button>
        </div>
      </form>
      <form className={styles.walletForm} onSubmit={send}>
        <h3>Make a payment</h3>
        <p className={styles.note}>Send DemoUSD to another wallet on Base Sepolia. An active rule also watches transfers made outside this page.</p>
        <label>Recipient address<input name="recipient" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={42} placeholder="0x…" required /></label>
        <label>Amount (DemoUSD)<input name="payment" inputMode="decimal" maxLength={85} placeholder="80" required /></label>
        <button className={styles.secondary} type="submit" disabled={!canWrite || state !== "active"}>Send DemoUSD</button>
        {state !== "active" && <p className={styles.note}>Wait for an active rule to send a payment here.</p>}
      </form>
    </>
  );
}
