import type { readMakerDemoEthClaim } from "../../lib/maker-wallet";
import type { BalanceState } from "../components/balances";

export type DemoEthFaucet = Awaited<ReturnType<typeof readMakerDemoEthClaim>>;

export function demoEthClaimState({ connected, onBase, wallet, faucet }: {
  connected: boolean;
  onBase: boolean;
  wallet: BalanceState<{ gas: bigint }> | null;
  faucet: BalanceState<DemoEthFaucet> | null;
}) {
  if (!connected) return "connect";
  if (!onBase) return "switch";
  if (faucet?.status === "ready") {
    if (faucet.values.claimed) return "claimed";
    if (faucet.values.faucet < faucet.values.amount) return "empty";
  }
  if (wallet?.status === "error" || faucet?.status === "error") return "retry";
  if (wallet?.status !== "ready" || faucet?.status !== "ready") return "loading";
  return wallet.values.gas === 0n ? "gas" : "claim";
}
