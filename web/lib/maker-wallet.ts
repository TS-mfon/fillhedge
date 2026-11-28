import { erc20Abi, parseAbi, type Address, type EIP1193Provider, type Hash } from "viem";
import { displayUnits, ETH_DECIMALS, USD_DECIMALS } from "./demo-model.ts";
import { makerFillAmounts, type MakerQuote, type MakerQuoteInput } from "./maker-rules.ts";
import { baseChain, baseClient, uniClient, unichainChain, waitForSuccess, walletFor, type WalletChain } from "./wallet.ts";

const makerDeskAbi = parseAbi([
  "function quotes(address) view returns (uint128 inventory, uint128 askPrice, uint128 minimumFill, uint128 maxBuybackPrice, uint64 windowSeconds, uint64 revision, bool hedgeEnabled)",
  "function saveQuote(uint128 inventory, uint128 askPrice, uint128 minimumFill, uint128 maxBuybackPrice, uint64 windowSeconds, bool hedgeEnabled) returns (uint64)",
  "function cancelQuote()",
  "function claimDemoEth()",
  "function claimedDemoEth(address) view returns (bool)",
  "function DEMO_ETH_CLAIM() view returns (uint256)",
  "function fillQuote(address maker, uint64 expectedRevision, uint128 amountOut) returns (bytes32)",
]);

const reserveAbi = parseAbi([
  "function reserves(address) view returns (uint256)",
  "function faucetBalance() view returns (uint256)",
  "function claimedDemoReserve(address) view returns (bool)",
  "function claimDemoReserve()",
  "function deposit(uint256)",
  "function withdraw(uint256)",
]);

export const DEMO_RESERVE_CLAIM = 5_000n * 10n ** BigInt(USD_DECIMALS);
export type MakerProgress = (message: string, hash?: Hash) => void;

export async function readMakerQuote(maker: Address, desk: Address, demoEth: Address) {
  const [data, balance, allowance] = await Promise.all([
    baseClient.readContract({ address: desk, abi: makerDeskAbi, functionName: "quotes", args: [maker] }),
    baseClient.readContract({ address: demoEth, abi: erc20Abi, functionName: "balanceOf", args: [maker] }),
    baseClient.readContract({ address: demoEth, abi: erc20Abi, functionName: "allowance", args: [maker, desk] }),
  ]);
  const [inventory, askPrice, minimumFill, maxBuybackPrice, windowSeconds, revision, hedgeEnabled] = data;
  const quote: MakerQuote = { inventory, askPrice, minimumFill, maxBuybackPrice, windowSeconds, revision, hedgeEnabled };
  const funded = balance < allowance ? balance : allowance;
  return { quote, buyable: inventory < funded ? inventory : funded };
}

export async function readMakerDemoEthClaim(account: Address, desk: Address, demoEth: Address) {
  const [claimed, amount, faucet] = await Promise.all([
    baseClient.readContract({ address: desk, abi: makerDeskAbi, functionName: "claimedDemoEth", args: [account] }),
    baseClient.readContract({ address: desk, abi: makerDeskAbi, functionName: "DEMO_ETH_CLAIM" }),
    baseClient.readContract({ address: demoEth, abi: erc20Abi, functionName: "balanceOf", args: [desk] }),
  ]);
  return { claimed, amount, faucet };
}

export async function readMakerReserve(account: Address, vault: Address, demoUsd: Address) {
  const [reserve, faucet, claimed, walletUsd, gas] = await Promise.all([
    uniClient.readContract({ address: vault, abi: reserveAbi, functionName: "reserves", args: [account] }),
    uniClient.readContract({ address: vault, abi: reserveAbi, functionName: "faucetBalance" }),
    uniClient.readContract({ address: vault, abi: reserveAbi, functionName: "claimedDemoReserve", args: [account] }),
    uniClient.readContract({ address: demoUsd, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
    uniClient.getBalance({ address: account }),
  ]);
  return { reserve, faucet, claimed, walletUsd, gas };
}

async function ensureMakerAllowance(
  provider: EIP1193Provider, account: Address, chain: WalletChain, token: Address, spender: Address,
  amount: bigint, symbol: "DemoETH" | "DemoUSD", report: MakerProgress,
) {
  const publicClient = chain.id === baseChain.id ? baseClient : uniClient;
  const allowance = await publicClient.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [account, spender] });
  if (allowance >= amount) return false;

  const decimals = symbol === "DemoETH" ? ETH_DECIMALS : USD_DECIMALS;
  report(`Approve ${displayUnits(amount, decimals)} ${symbol} in your wallet…`);
  const wallet = await walletFor(provider, account, chain);
  const hash = await wallet.writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [spender, amount] });
  report(`Waiting for the ${symbol} approval receipt…`, hash);
  await waitForSuccess(hash, `The ${symbol} approval reverted on ${chain.name}.`, chain);
  return true;
}

export async function publishMakerQuote(
  provider: EIP1193Provider, account: Address, desk: Address, demoEth: Address, rules: MakerQuoteInput, report: MakerProgress,
  expected?: Pick<MakerQuote, "inventory" | "revision">,
) {
  const checkInventory = async () => {
    if (!expected) return;
    const [inventory, , , , , revision] = await baseClient.readContract({ address: desk, abi: makerDeskAbi, functionName: "quotes", args: [account] });
    if (inventory !== expected.inventory || revision !== expected.revision) {
      throw new Error("The quote inventory has changed. Review the current inventory before saving.");
    }
  };
  await checkInventory();
  const approved = await ensureMakerAllowance(provider, account, baseChain, demoEth, desk, rules.inventory, "DemoETH", report);
  if (approved) await checkInventory();
  const { inventory, askPrice, minimumFill, maxBuybackPrice, windowSeconds, hedgeEnabled } = rules;
  report("Confirm the quote rules in your wallet…");
  const wallet = await walletFor(provider, account);
  const hash = await wallet.writeContract({ address: desk, abi: makerDeskAbi, functionName: "saveQuote", args: [inventory, askPrice, minimumFill, maxBuybackPrice, windowSeconds, hedgeEnabled] });
  report("Waiting for the quote publication receipt…", hash);
  await waitForSuccess(hash, "Quote publication reverted on Base Sepolia.");
  return hash;
}

export async function makerDeskAction(
  provider: EIP1193Provider, account: Address, desk: Address, action: "cancelQuote" | "claimDemoEth", report: MakerProgress,
) {
  const label = action === "cancelQuote" ? "quote cancellation" : "DemoETH claim";
  report(`Confirm the ${label} in your wallet…`);
  const wallet = await walletFor(provider, account);
  const hash = await wallet.writeContract({ address: desk, abi: makerDeskAbi, functionName: action });
  report(`Waiting for the ${label} receipt…`, hash);
  await waitForSuccess(hash, `The ${label} reverted on Base Sepolia.`);
  return hash;
}

export async function buyMakerQuote(
  provider: EIP1193Provider, account: Address, desk: Address, demoUsd: Address, maker: Address,
  quote: MakerQuote, amount: bigint, report: MakerProgress,
) {
  const amounts = makerFillAmounts(quote, amount);
  if (!amounts) throw new Error("Enter an amount within the remaining quote inventory.");
  await ensureMakerAllowance(provider, account, baseChain, demoUsd, desk, amounts.proceeds, "DemoUSD", report);
  report("Confirm the Base quote fill in your wallet…");
  const wallet = await walletFor(provider, account);
  return wallet.writeContract({ address: desk, abi: makerDeskAbi, functionName: "fillQuote", args: [maker, quote.revision, amount] });
}

export async function claimMakerReserve(provider: EIP1193Provider, account: Address, vault: Address, report: MakerProgress) {
  report("Confirm the reserve faucet claim in your wallet…");
  const wallet = await walletFor(provider, account, unichainChain);
  const hash = await wallet.writeContract({ address: vault, abi: reserveAbi, functionName: "claimDemoReserve" });
  report("Waiting for the Unichain reserve claim receipt…", hash);
  await waitForSuccess(hash, "The reserve claim reverted on Unichain Sepolia.", unichainChain);
  return hash;
}

export async function changeMakerReserve(
  provider: EIP1193Provider, account: Address, vault: Address, demoUsd: Address, action: "deposit" | "withdraw", amount: bigint, report: MakerProgress,
) {
  if (action === "deposit") await ensureMakerAllowance(provider, account, unichainChain, demoUsd, vault, amount, "DemoUSD", report);
  const label = action === "deposit" ? "deposit" : "withdrawal";
  report(`Confirm the reserve ${label} in your wallet…`);
  const wallet = await walletFor(provider, account, unichainChain);
  const hash = await wallet.writeContract({ address: vault, abi: reserveAbi, functionName: action, args: [amount] });
  report(`Waiting for the reserve ${label} receipt…`, hash);
  await waitForSuccess(hash, `The reserve ${label} reverted on Unichain Sepolia.`, unichainChain);
  return hash;
}
