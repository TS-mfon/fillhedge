import { useEffect, useState } from "react";
import type { Address, Hash } from "viem";
import { displayUnits, ETH_DECIMALS, explorers, networkNames, shortAddress, USD_DECIMALS } from "../../lib/demo-model";
import type { Deployment } from "../../lib/demo-deployment";
import type { TokenBalances } from "../../lib/wallet";

export type BalanceState<T> = { status: "loading" } | { status: "error" } | { status: "ready"; values: T };
type ReserveBalance = Pick<TokenBalances, "usd">;
type BalanceRead<T> = { load: () => Promise<T>; refresh: number; receipt: Hash | null; state: BalanceState<T> };

export function useBalance<T>(load: (() => Promise<T>) | null, refresh: number, receipt: Hash | null, retainValues = false): BalanceState<T> | null {
  const [result, setResult] = useState<BalanceRead<T> | null>(null);

  useEffect(() => {
    if (!load) return;
    let active = true;
    void load().then(
      (values) => { if (active) setResult({ load, receipt, refresh, state: { status: "ready", values } }); },
      () => { if (active) setResult({ load, receipt, refresh, state: { status: "error" } }); },
    );
    return () => { active = false; };
  }, [load, receipt, refresh]);

  if (!load) return null;
  if (retainValues && result?.load === load && result.state.status === "ready") return result.state;
  if (result?.load !== load || result.receipt !== receipt || result.refresh !== refresh) return { status: "loading" };
  return result.state;
}

export function BalancePanel({ deployment, desk, vault, account, wallet, refresh }: {
  deployment: Deployment | null;
  desk: BalanceState<TokenBalances> | null;
  vault: BalanceState<ReserveBalance> | null;
  account: Address | null;
  wallet: BalanceState<TokenBalances> | null;
  refresh: () => void;
}) {
  return (
    <section className="balance-section" aria-labelledby="balance-title">
      <div className="balance-heading">
        <h2 id="balance-title">Current balances</h2>
        {deployment ? <button className="text-button" type="button" onClick={refresh}>Refresh balances</button> : null}
      </div>
      <div className="balance-grid">
        <BalanceItem label="Quote desk" network="base" address={deployment?.base.desk} balance={desk} />
        <BalanceItem label="Hedge reserve" network="unichain" address={deployment?.unichain.vault} balance={vault} />
        {account ? <BalanceItem label="Connected wallet" network="base" address={account} balance={wallet} /> : null}
      </div>
    </section>
  );
}

function BalanceItem({ label, network, address, balance }: {
  label: string;
  network: "base" | "unichain";
  address?: Address;
  balance: BalanceState<ReserveBalance & Partial<TokenBalances>> | null;
}) {
  return (
    <div className="balance-item">
      <div className="balance-item-heading">
        <h3>{label}</h3>
        {address ? (
          <a href={`${explorers[network]}/address/${address}`} title={address} target="_blank" rel="noreferrer">{shortAddress(address)}</a>
        ) : null}
      </div>
      <p className="balance-network">{networkNames[network]}</p>
      {balance?.status === "ready" ? (
        <dl>
          {balance.values.eth !== undefined ? <div><dt>DemoETH</dt><dd>{displayUnits(balance.values.eth, ETH_DECIMALS)}</dd></div> : null}
          <div><dt>DemoUSD</dt><dd>{displayUnits(balance.values.usd, USD_DECIMALS)}</dd></div>
        </dl>
      ) : (
        <p className="balance-state">{balance?.status === "loading" ? "Reading balances…" : balance?.status === "error" ? "Balance read failed." : "Available after deployment."}</p>
      )}
    </div>
  );
}
