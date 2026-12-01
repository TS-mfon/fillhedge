import { createWalletClient, encodeFunctionData, erc20Abi, isAddressEqual, keccak256, type Hash } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { estimateL1Fee } from 'viem/op-stack';
import { DEMO_MINIMUM, DEMO_PAYMENT, DEMO_TARGET, type RefillDeployment, type RefillRegistration, type RefillRule } from '../refill-model.ts';
import { baseClient, baseTransport } from './chains.ts';
import { sponsorNonce } from './demo-policy.ts';
import { readRefillPosition, readRefillRegistration } from './refill-status.ts';

type DemoState = {
  chainId: number;
  latest: number;
  pending: number;
  balance: bigint;
  nativeBalance: bigint;
  reserve: bigint;
  rule: RefillRule<bigint>;
  registration: RefillRegistration<bigint> | null;
};
type Readiness = { available: true; nonce: number } | { available: false; reason: string; status: number };
type Sponsor = NonNullable<ReturnType<typeof getRefillSponsor>>;
type BroadcastResult = { hash: Hash } | { reason: string; status: number };

export function getRefillSponsor(deployment: RefillDeployment) {
  const key = process.env.FILLHEDGE_REFILL_SPONSOR_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return null;
  try {
    const account = privateKeyToAccount(key as `0x${string}`);
    return isAddressEqual(account.address, deployment.demo.wallet) ? account : null;
  } catch {
    return null;
  }
}

export function refillDemoReadiness(state: DemoState, maxNonce: number): Readiness {
  if (state.chainId !== 84532) return { available: false, reason: 'The testnet connection is unavailable.', status: 503 };
  const next = sponsorNonce(state.latest, state.pending, maxNonce);
  if (next.error === 'pending') return { available: false, reason: 'A demo payment is already in progress.', status: 409 };
  if (next.error === 'exhausted') return { available: false, reason: 'The live demo has used its sponsored payment budget.', status: 429 };
  if (state.nativeBalance === 0n) return { available: false, reason: 'The demo wallet needs Base Sepolia ETH to cover network fees.', status: 503 };
  if (state.reserve < DEMO_PAYMENT) return { available: false, reason: 'The demo reserve has less than 80 DemoUSD left.', status: 503 };

  const { rule, registration } = state;
  if (!rule.enabled || rule.version === 0n || rule.minimum !== DEMO_MINIMUM || rule.target !== DEMO_TARGET ||
    !registration?.enabled || registration.version !== rule.version || registration.fromBlock !== rule.updatedAtBlock) {
    return { available: false, reason: 'The demo rule is waiting for its network to be ready.', status: 503 };
  }
  if (state.balance !== DEMO_TARGET) {
    const reason = state.balance < DEMO_TARGET ? 'The demo wallet is waiting for its balance to refill.' : 'The demo wallet has a balance above its 100 DemoUSD starting amount.';
    return { available: false, reason, status: 409 };
  }
  return { available: true, nonce: next.nonce };
}

export async function readRefillDemo(deployment: RefillDeployment, account: Sponsor) {
  const address = account.address;
  const [blockNumber, chainId, registration] = await Promise.all([
    baseClient.getBlockNumber({ cacheTime: 0 }),
    baseClient.getChainId(),
    readRefillRegistration(address, deployment.lasna).catch(() => null),
  ]);
  const [position, latest, pending] = await Promise.all([
    readRefillPosition(address, deployment.base, blockNumber),
    baseClient.getTransactionCount({ address, blockNumber }),
    baseClient.getTransactionCount({ address, blockTag: 'pending' }),
  ]);
  return {
    readiness: refillDemoReadiness({ ...position, chainId, latest, pending, registration }, deployment.demo.maxNonce),
    nativeBalance: position.nativeBalance,
  };
}

export async function sendRefillDemo(deployment: RefillDeployment, account: Sponsor): Promise<BroadcastResult> {
  const { readiness, nativeBalance } = await readRefillDemo(deployment, account);
  if (!readiness.available) return readiness;

  const { token } = deployment.base;
  const { recipient } = deployment.demo;
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [recipient, DEMO_PAYMENT] });
  const wallet = createWalletClient({ account, chain: baseClient.chain, transport: baseTransport });
  const [prepared, l1Fee, simulation] = await Promise.all([
    wallet.prepareTransactionRequest({ to: token, data, nonce: readiness.nonce }),
    estimateL1Fee(baseClient, { account: account.address, to: token, data }),
    baseClient.simulateContract({ account: account.address, address: token, abi: erc20Abi, functionName: 'transfer', args: [recipient, DEMO_PAYMENT] }),
  ]);
  if (!simulation.result) return { reason: 'The demo wallet could not send its 80 DemoUSD payment.', status: 503 };
  const gasPrice = prepared.maxFeePerGas ?? prepared.gasPrice;
  if (gasPrice === undefined || prepared.gas > 100_000n || nativeBalance < prepared.gas * gasPrice + l1Fee) {
    return { reason: 'The demo wallet needs more Base Sepolia ETH to cover network fees.', status: 503 };
  }

  const serializedTransaction = await wallet.signTransaction(prepared);
  const hash = keccak256(serializedTransaction);
  try {
    const acknowledged = await baseClient.sendRawTransaction({ serializedTransaction });
    if (acknowledged.toLowerCase() !== hash) throw new Error('Unexpected transaction acknowledgement');
  } catch (error) {
    console.warn('Refill demo broadcast acknowledgement unavailable', error instanceof Error ? error.name : 'UnknownError');
    const observed = await baseClient.getTransaction({ hash }).catch(() => null);
    if (!observed) {
      const pending = await baseClient.getTransactionCount({ address: account.address, blockTag: 'pending' }).catch(() => null);
      return pending !== null && pending > readiness.nonce
        ? { reason: 'Another demo payment used this slot. Try again after the wallet refills.', status: 409 }
        : { reason: 'The network could not confirm submission. Check demo availability before trying again.', status: 503 };
    }
  }
  return { hash };
}
