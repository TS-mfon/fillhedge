import { useId, useState, type ReactNode } from "react";
import { displayUnits, ETH_DECIMALS, USD_DECIMALS } from "../../lib/demo-model";
import { MAX_UINT256, parseTokenAmount } from "../../lib/maker-rules";
import { DEMO_RESERVE_CLAIM, type readMakerReserve } from "../../lib/maker-wallet";
import type { BalanceState } from "../components/balances";
import type { DemoEthFaucet, demoEthClaimState } from "./maker-presentation";
import styles from "./maker.module.css";

type InventoryFundingProps = {
  state: ReturnType<typeof demoEthClaimState>;
  faucet: BalanceState<DemoEthFaucet> | null;
  inventory: bigint | undefined;
  busy: boolean;
  onSwitch: () => void;
  onRetry: () => void;
  onClaim: () => void;
};

export function InventoryFunding(props: InventoryFundingProps) {
  return (
    <section className="desk-panel" aria-labelledby="maker-inventory-title">
      <div className="panel-heading">
        <h2 id="maker-inventory-title">Inventory to sell</h2>
        <p>DemoETH in your Base Sepolia wallet is the inventory you can list for buyers.</p>
      </div>
      {props.inventory !== undefined ? (
        <dl className={styles.metrics}>
          <div><dt>Available in your wallet</dt><dd>{displayUnits(props.inventory, ETH_DECIMALS)} DemoETH</dd></div>
        </dl>
      ) : null}
      <div className={styles.fundingAction}>
        <DemoEthClaim {...props} />
      </div>
    </section>
  );
}

function DemoEthClaim({ state, faucet, busy, onSwitch, onRetry, onClaim }: InventoryFundingProps) {
  switch (state) {
    case "connect":
      return <p>Connect your wallet to claim a one-time supply of DemoETH.</p>;
    case "switch":
      return (
        <>
          <p>DemoETH is claimed on Base Sepolia.</p>
          <button className="secondary-button" type="button" disabled={busy} onClick={onSwitch}>Switch to Base Sepolia</button>
        </>
      );
    case "retry":
      return (
        <>
          <p>We couldn’t check your wallet balance or claim availability. Try the read again.</p>
          <button className="secondary-button" type="button" disabled={busy} onClick={onRetry}>Retry funding check</button>
        </>
      );
    case "loading":
      return <p role="status">Checking your Base Sepolia balance and DemoETH availability…</p>;
    case "gas":
      return (
        <>
          <p>Your wallet needs Base Sepolia ETH to pay the network fee for claiming DemoETH.</p>
          <a className="fh-link-secondary" href="https://docs.base.org/get-started/get-funds" target="_blank" rel="noreferrer">
            Get Base Sepolia ETH <span aria-hidden="true">↗</span>
          </a>
        </>
      );
    case "claimed":
      return <p>This wallet has already used its one-time DemoETH claim. You can list any DemoETH in your wallet.</p>;
    case "empty":
      return <p>The faucet has too little DemoETH for another claim. You can list any DemoETH in your wallet.</p>;
    case "claim": {
      const amount = faucet?.status === "ready" ? faucet.values.amount : undefined;
      if (amount === undefined) return null;
      return (
        <>
          <p>Each wallet can claim test inventory once. Your wallet pays the Base Sepolia network fee.</p>
          <button className="secondary-button" type="button" disabled={busy} onClick={onClaim}>
            Claim {displayUnits(amount, ETH_DECIMALS)} DemoETH
          </button>
        </>
      );
    }
  }
}

type Reserve = Awaited<ReturnType<typeof readMakerReserve>>;

export function ReserveEditor({ values, busy, gate, onClaim, onChange }: {
  values: Reserve | null;
  busy: boolean;
  gate: ReactNode;
  onClaim: () => void;
  onChange: (action: "deposit" | "withdraw", amount: bigint) => void;
}) {
  return (
    <section className="desk-panel" aria-labelledby="maker-reserve-title">
      <div className="panel-heading">
        <h2 id="maker-reserve-title">Money for buybacks</h2>
        <p>Only DemoUSD held in your Unichain Sepolia reserve can pay for a buyback.</p>
      </div>
      {values ? (
        <dl className={styles.metrics}>
          <div><dt>Your reserve</dt><dd>{displayUnits(values.reserve, USD_DECIMALS)} DemoUSD</dd></div>
          <div><dt>In your Unichain wallet</dt><dd>{displayUnits(values.walletUsd, USD_DECIMALS)} DemoUSD</dd></div>
        </dl>
      ) : null}
      {gate ?? (values ? <ReserveActions values={values} busy={busy} onClaim={onClaim} onChange={onChange} /> : null)}
    </section>
  );
}

function ReserveActions({ values, busy, onClaim, onChange }: {
  values: Reserve;
  busy: boolean;
  onClaim: () => void;
  onChange: (action: "deposit" | "withdraw", amount: bigint) => void;
}) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const errorId = useId();

  function change(action: "deposit" | "withdraw") {
    if (busy) return;
    const amount = parseTokenAmount(input, USD_DECIMALS, MAX_UINT256);
    if (!amount) { setError("Enter a positive DemoUSD amount with up to 6 decimal places."); return; }
    const available = action === "deposit" ? values.walletUsd : values.reserve;
    if (amount > available) {
      setError(action === "deposit" ? "You’re trying to deposit more than your Unichain wallet holds." : "You’re trying to withdraw more than your reserve holds.");
      return;
    }
    setError("");
    onChange(action, amount);
  }

  return (
    <div className={styles.fundingAction}>
      {values.claimed ? <p>This wallet has already used its one-time reserve claim.</p> : values.faucet < DEMO_RESERVE_CLAIM ? (
        <p>The faucet has too little DemoUSD for another test reserve claim.</p>
      ) : (
        <button className="secondary-button" type="button" disabled={busy} onClick={onClaim}>
          Claim {displayUnits(DEMO_RESERVE_CLAIM, USD_DECIMALS)} DemoUSD for your reserve
        </button>
      )}
      <div className={styles.form}>
        <label className={styles.field}>
          <span>Transfer amount <small>DemoUSD</small></span>
          <input inputMode="decimal" autoComplete="off" maxLength={100} disabled={busy} value={input}
            aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
            onChange={(event) => { setInput(event.target.value); setError(""); }} />
        </label>
        {error ? <p id={errorId} className="action-feedback error" role="alert">{error}</p> : null}
        <div className={styles.actions}>
          <button className="secondary-button" type="button" disabled={busy} onClick={() => change("deposit")}>Deposit to reserve</button>
          <button className="secondary-button" type="button" disabled={busy} onClick={() => change("withdraw")}>Withdraw to wallet</button>
        </div>
      </div>
    </div>
  );
}
