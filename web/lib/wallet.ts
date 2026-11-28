import { BaseError, createPublicClient, createWalletClient, custom, erc20Abi, http, type Address, type EIP1193Provider, type Hash } from "viem";
import { baseSepolia, unichainSepolia } from "viem/chains";
import { isChainAddress, SALE_PROCEEDS, type Scenario } from "./demo-model.ts";
import type { Deployment } from "./demo-deployment";

export const baseChain = baseSepolia;
export const unichainChain = unichainSepolia;
export type WalletChain = typeof baseChain | typeof unichainChain;

export const baseClient = createPublicClient({
  chain: baseSepolia,
  transport: http(process.env.NEXT_PUBLIC_BASE_RPC_URL || undefined, { batch: true, retryCount: 1, timeout: 10_000 }),
});
export const uniClient = createPublicClient({
  chain: unichainSepolia,
  transport: http(process.env.NEXT_PUBLIC_UNICHAIN_RPC_URL || undefined, { batch: true, retryCount: 1, timeout: 10_000 }),
});

const deskAbi = [
  { type: "function", name: "claimDemoUsd", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "hasClaimedDemoUsd", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "fillQuote", stateMutability: "nonpayable", inputs: [{ type: "uint8" }], outputs: [{ type: "bytes32" }] },
] as const;

type TokenPair = { demoEth: Address; demoUsd: Address };

export type TokenBalances = { eth: bigint; usd: bigint };

export async function readBaseBalances(owner: Address, tokens: TokenPair): Promise<TokenBalances> {
  const [eth, usd] = await Promise.all([
    baseClient.readContract({ address: tokens.demoEth, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
    baseClient.readContract({ address: tokens.demoUsd, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
  ]);
  return { eth, usd };
}

export async function readVaultReserve(deployment: Deployment["unichain"]) {
  const usd = await uniClient.readContract({
    address: deployment.demoUsd, abi: erc20Abi, functionName: "balanceOf", args: [deployment.vault],
  });
  return { usd };
}

export async function readWalletBalances(owner: Address, base: Deployment["base"]) {
  const [tokens, claimed, gas] = await Promise.all([
    readBaseBalances(owner, base),
    baseClient.readContract({ address: base.desk, abi: deskAbi, functionName: "hasClaimedDemoUsd", args: [owner] }),
    baseClient.getBalance({ address: owner }),
  ]);
  return { ...tokens, claimed, gas };
}

export function injectedProvider(): EIP1193Provider | undefined {
  return (window as Window & { ethereum?: EIP1193Provider }).ethereum;
}

export function activeAccount(accounts: unknown): Address | null {
  if (!Array.isArray(accounts) || !isChainAddress(accounts[0])) return null;
  return accounts[0];
}

export function chainNumber(value: unknown): number | null {
  if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

export function switchToBase(provider: EIP1193Provider) {
  return switchWalletChain(provider, baseChain);
}

export async function switchWalletChain(provider: EIP1193Provider, chain: WalletChain) {
  const chainId = `0x${chain.id.toString(16)}` as const;
  const params: [{ chainId: string }] = [{ chainId }];

  try {
    await provider.request({ method: "wallet_switchEthereumChain", params });
  } catch (error) {
    if (errorCode(error) !== 4902) throw error;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId,
        chainName: chain.name,
        nativeCurrency: chain.nativeCurrency,
        rpcUrls: [...chain.rpcUrls.default.http],
        blockExplorerUrls: [chain.blockExplorers.default.url],
      }],
    });
    if (chainNumber(await provider.request({ method: "eth_chainId" })) !== chain.id) {
      await provider.request({ method: "wallet_switchEthereumChain", params });
    }
  }
}

function errorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error ? error.code : undefined;
}

export function walletError(error: unknown): string {
  if (errorCode(error) === 4001 || (error instanceof BaseError && error.walk((cause) => errorCode(cause) === 4001))) {
    return "The wallet request was declined.";
  }
  if (error instanceof BaseError) return error.shortMessage;
  return error instanceof Error ? error.message : "The wallet request failed. Try again.";
}

export async function walletFor(provider: EIP1193Provider, account: Address, target: WalletChain = baseChain) {
  const [accounts, chain] = await Promise.all([
    provider.request({ method: "eth_accounts" }), provider.request({ method: "eth_chainId" }),
  ]);
  if (activeAccount(accounts)?.toLowerCase() !== account.toLowerCase()) throw new Error("Select your connected account in the wallet.");
  if (chainNumber(chain) !== target.id) throw new Error(`Switch your wallet to ${target.name}.`);
  return createWalletClient({ account, chain: target, transport: custom(provider, { retryCount: 0 }) });
}

export async function waitForSuccess(hash: Hash, failureMessage: string, chain: WalletChain = baseChain) {
  const client = chain.id === baseChain.id ? baseClient : uniClient;
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== "success") throw new Error(failureMessage);
}

export async function claimDemoUsd(provider: EIP1193Provider, account: Address, desk: Address, onSubmitted: (hash: Hash) => void) {
  const client = await walletFor(provider, account);
  const hash = await client.writeContract({ address: desk, abi: deskAbi, functionName: "claimDemoUsd" });
  onSubmitted(hash);
  await waitForSuccess(hash, "The DemoUSD claim reverted on Base Sepolia.");
}

export async function fillFromWallet(
  provider: EIP1193Provider,
  account: Address,
  base: Deployment["base"],
  scenario: Scenario,
  onProgress: (message: string) => void,
) {
  const allowance = await baseClient.readContract({
    address: base.demoUsd, abi: erc20Abi, functionName: "allowance", args: [account, base.desk],
  });

  if (allowance < SALE_PROCEEDS) {
    onProgress("Approve 2,050 DemoUSD in your wallet…");
    const client = await walletFor(provider, account);
    const approval = await client.writeContract({
      address: base.demoUsd, abi: erc20Abi, functionName: "approve", args: [base.desk, SALE_PROCEEDS],
    });
    onProgress("Waiting for the approval receipt…");
    await waitForSuccess(approval, "The DemoUSD approval reverted on Base Sepolia.");
  }

  onProgress("Confirm the Base quote fill in your wallet…");
  const client = await walletFor(provider, account);
  return client.writeContract({ address: base.desk, abi: deskAbi, functionName: "fillQuote", args: [scenario] });
}
