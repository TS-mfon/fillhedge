import { isAddressEqual, parseEventLogs, TransactionReceiptNotFoundError, zeroAddress, type Hash, type Log } from 'viem';
import {
  isRefillOutcome, refillRequestedEvent, refillResultEvent, refillTransferEvent,
  type RefillDeployment, type RefillOrigin, type RefillProof, type RefillRequest, type RefillResult,
} from '../refill-model.ts';
import { firstBlockAtOrAfter } from './blocks.ts';
import { baseClient, lasnaClient } from './chains.ts';

type Reference = { hash: Hash; logIndex?: number };
const cursors = new Map<string, bigint>();
const requests = new Map<string, RefillRequest>();
const results = new Map<string, RefillResult>();

export class RefillEvidenceError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function parseRefillReference(hash: string | null, log: string | null): Reference | null {
  if (!hash || !/^0x[0-9a-f]{64}$/i.test(hash)) return null;
  const ref = { hash: hash.toLowerCase() as Hash };
  if (log === null) return ref;
  if (!/^\d{1,16}$/.test(log) || !Number.isSafeInteger(Number(log))) return null;
  return { ...ref, logIndex: Number(log) };
}

export function decodeRefillOrigin(logs: Log[], ref: Reference, { base }: RefillDeployment, block: bigint, timestamp: number): RefillOrigin {
  const tokenLogs = logs.filter((log) => isAddressEqual(log.address, base.token) && !log.removed &&
    log.blockNumber === block && log.transactionHash?.toLowerCase() === ref.hash);
  const payments = parseEventLogs({ abi: [refillTransferEvent], logs: tokenLogs, strict: true }).filter((log) => {
    const { from, to, value } = log.args;
    return (ref.logIndex === undefined || log.logIndex === ref.logIndex) && value > 0n &&
      !isAddressEqual(from, zeroAddress) && !isAddressEqual(to, zeroAddress) &&
      !isAddressEqual(from, to) && !isAddressEqual(to, base.vault);
  });

  const [payment] = payments;
  if (!payment || payment.logIndex === null) {
    throw new RefillEvidenceError('No eligible DemoUSD payment was found in this transaction.', 404);
  }
  if (payments.length > 1) {
    throw new RefillEvidenceError('This transaction contains more than one payment. Include the payment log index from BaseScan.', 409);
  }

  return {
    hash: ref.hash, wallet: payment.args.from, recipient: payment.args.to, amount: payment.args.value.toString(),
    logIndex: payment.logIndex, blockNumber: block.toString(), timestamp,
  };
}

async function readOrigin(ref: Reference, deployment: RefillDeployment) {
  const receipt = await baseClient.getTransactionReceipt({ hash: ref.hash }).catch((error: unknown) => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt) return null;
  if (receipt.status !== 'success') throw new RefillEvidenceError('The payment reverted on Base Sepolia.', 422);
  if (receipt.blockNumber < BigInt(deployment.base.startBlock)) {
    throw new RefillEvidenceError('This payment came before Wallet Refill was deployed.', 404);
  }

  const block = await baseClient.getBlock({ blockHash: receipt.blockHash });
  return decodeRefillOrigin(receipt.logs, ref, deployment, receipt.blockNumber, Number(block.timestamp));
}

function remember<Key, Value>(cache: Map<Key, Value>, key: Key, value: Value) {
  if (!cache.has(key) && cache.size >= 256) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, value);
}

async function scanRange(client: typeof baseClient | typeof lasnaClient, key: string, first: (tip: bigint) => bigint | Promise<bigint>) {
  const tip = await client.getBlockNumber({ cacheTime: 0 });
  const cursorKey = `${client.chain.id}/${key}`;
  const cached = cursors.get(cursorKey);
  const fromBlock = cached !== undefined && cached <= tip ? cached : await first(tip);
  if (fromBlock > tip) return null;
  // The public Base Sepolia RPC allows at most 200 blocks per eth_getLogs call.
  const blockLimit = client.chain.id === baseClient.chain.id ? 200n : 1_000n;
  const lastBlock = fromBlock + blockLimit - 1n;
  const toBlock = lastBlock < tip ? lastBlock : tip;
  const next = toBlock < tip ? toBlock + 1n : toBlock - fromBlock > 3n ? toBlock - 3n : fromBlock;
  return { fromBlock, toBlock, advance: () => remember(cursors, cursorKey, next) };
}

function correlation(origin: RefillOrigin) {
  return { originTxHash: origin.hash, originLogIndex: BigInt(origin.logIndex), wallet: origin.wallet };
}

function matchesOrigin(args: ReturnType<typeof correlation>, origin: RefillOrigin) {
  return args.originTxHash.toLowerCase() === origin.hash && args.originLogIndex === BigInt(origin.logIndex) &&
    isAddressEqual(args.wallet, origin.wallet);
}

async function readRequest(origin: RefillOrigin, { reactor, startBlock }: RefillDeployment['lasna']): Promise<RefillRequest | null> {
  const key = `${reactor}/${origin.blockNumber}/${origin.hash}/${origin.logIndex}`;
  const cached = requests.get(key);
  if (cached) return cached;
  const start = BigInt(startBlock);
  const range = await scanRange(lasnaClient, key, (tip) => start >= tip ? start : firstBlockAtOrAfter(
    start, tip, BigInt(Math.max(0, origin.timestamp - 30)),
    async (blockNumber) => (await lasnaClient.getBlock({ blockNumber })).timestamp,
  ));
  if (!range) return null;
  const { advance, ...blocks } = range;
  const logs = await lasnaClient.getLogs({ address: reactor, event: refillRequestedEvent, args: correlation(origin), strict: true, ...blocks });
  const log = logs.find((row) => !row.removed && isAddressEqual(row.address, reactor) && matchesOrigin(row.args, origin) &&
    row.args.originBlock === BigInt(origin.blockNumber));
  if (!log?.transactionHash || !log.blockHash) {
    advance();
    return null;
  }
  const block = await lasnaClient.getBlock({ blockHash: log.blockHash });
  const request = { hash: log.transactionHash, version: log.args.version.toString(), timestamp: Number(block.timestamp) };
  remember(requests, key, request);
  return request;
}

async function readResult(origin: RefillOrigin, { vault }: RefillDeployment['base']): Promise<RefillResult | null> {
  const key = `${vault}/${origin.blockNumber}/${origin.hash}/${origin.logIndex}`;
  const cached = results.get(key);
  if (cached) return cached;
  const range = await scanRange(baseClient, key, () => BigInt(origin.blockNumber));
  if (!range) return null;
  const { advance, ...blocks } = range;
  const logs = await baseClient.getLogs({ address: vault, event: refillResultEvent, args: correlation(origin), strict: true, ...blocks });
  const log = logs.find((row) => !row.removed && isAddressEqual(row.address, vault) && matchesOrigin(row.args, origin));
  if (!log?.transactionHash || !log.blockHash) {
    advance();
    return null;
  }
  const { outcome, balanceBefore, balanceAfter, reserveAfter, amount, version } = log.args;
  if (!isRefillOutcome(outcome)) throw new Error('Unknown refill outcome');
  const block = await baseClient.getBlock({ blockHash: log.blockHash });
  const result = {
    hash: log.transactionHash, outcome, timestamp: Number(block.timestamp), balanceBefore: balanceBefore.toString(),
    balanceAfter: balanceAfter.toString(), reserveAfter: reserveAfter.toString(), amount: amount.toString(), version: version.toString(),
  };
  remember(results, key, result);
  return result;
}

export async function readRefillProof(ref: Reference, deployment: RefillDeployment): Promise<RefillProof> {
  const origin = await readOrigin(ref, deployment);
  if (!origin) return { origin: null, request: null, result: null };
  const [request, result] = await Promise.allSettled([readRequest(origin, deployment.lasna), readResult(origin, deployment.base)]);
  const unavailable: NonNullable<RefillProof['unavailable']> = [];
  if (request.status === 'rejected') unavailable.push('Reactive Lasna');
  if (result.status === 'rejected') unavailable.push('Base Sepolia');
  return {
    origin,
    request: request.status === 'fulfilled' ? request.value : null,
    result: result.status === 'fulfilled' ? result.value : null,
    ...(unavailable.length ? { unavailable } : {}),
  };
}
