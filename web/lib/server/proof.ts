import { TransactionReceiptNotFoundError, parseAbiItem, parseEventLogs, type Address, type Hash } from 'viem';
import { firstBlockAtOrAfter } from './blocks';
import { baseClient, deployment, lasnaClient, unichainClient } from './chains';

const quoteFilled = parseAbiItem('event QuoteFilled(bytes32 indexed fillId, address indexed buyer, uint8 indexed scenario, uint256 amountOut, uint256 saleProceeds, uint256 maxSpend, uint64 deadline)');
const hedgeRequested = parseAbiItem('event HedgeRequested(bytes32 indexed fillId, bytes32 indexed originTxHash, uint256 amountOut, uint256 maxSpend, uint64 deadline)');
const hedgeResult = parseAbiItem('event HedgeResult(bytes32 indexed fillId, bytes32 indexed originTxHash, uint8 outcome, uint256 amountBought, uint256 amountSpent)');

const sourceCache = new Map<Hash, Origin>();
const scanPositions = new Map<string, bigint>();
const reactiveReceipts = new Map<Hash, Receipt>();
const callbackReceipts = new Map<Hash, CallbackReceipt>();

class ProofError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function readOrigin(hash: Hash, desk: Address): Promise<Origin | null> {
  const known = sourceCache.get(hash);
  if (known) return known;
  const receipt = await baseClient.getTransactionReceipt({ hash }).catch((error: unknown) => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt) return null;
  if (receipt.status !== 'success') throw new ProofError(422, 'The Base transaction reverted.');

  const [log] = parseEventLogs({
    abi: [quoteFilled],
    logs: receipt.logs.filter((entry) => entry.address.toLowerCase() === desk.toLowerCase()),
    strict: true,
  });
  if (!log) throw new ProofError(404, 'This transaction did not fill a FillHedge quote.');

  const block = await baseClient.getBlock({ blockNumber: receipt.blockNumber });
  const timestampMs = (block as { timestampMs?: unknown }).timestampMs;
  const origin: Origin = {
    hash,
    fillId: log.args.fillId,
    buyer: log.args.buyer,
    scenario: log.args.scenario,
    amountOut: log.args.amountOut.toString(),
    saleProceeds: log.args.saleProceeds.toString(),
    maxSpend: log.args.maxSpend.toString(),
    deadline: Number(log.args.deadline),
    timestamp: Number(block.timestamp),
    ...(typeof timestampMs === 'string' && /^0x[0-9a-f]+$/i.test(timestampMs) ? { timestampMs: Number(BigInt(timestampMs)) } : {}),
  };
  keepRecent(sourceCache, hash, origin);
  return origin;
}

type Origin = {
  hash: Hash;
  fillId: Hash;
  buyer: Address;
  scenario: number;
  amountOut: string;
  saleProceeds: string;
  maxSpend: string;
  deadline: number;
  timestamp: number;
  timestampMs?: number;
};

type Receipt = { hash: Hash; timestamp: number };
type CallbackReceipt = Receipt & { outcome: number; amountBought: string; amountSpent: string };

function keepRecent<Key, Value>(cache: Map<Key, Value>, key: Key, value: Value) {
  if (cache.size >= 256) cache.clear();
  cache.set(key, value);
}

type EvidenceClient = typeof lasnaClient | typeof unichainClient;

async function evidenceRange(client: EvidenceClient, startBlock: string, origin: Origin) {
  const tip = await client.getBlock();
  const start = BigInt(startBlock);
  if (tip.number < start) return null;

  const key = `${client.chain.id}/${origin.hash}`;
  const cached = scanPositions.get(key);
  const fromBlock = cached !== undefined && cached <= tip.number ? cached : await firstBlockAtOrAfter(
    start, tip.number, BigInt(origin.timestamp - 30),
    async (number) => (await client.getBlock({ blockNumber: number })).timestamp,
  );
  const toBlock = fromBlock + 999n < tip.number ? fromBlock + 999n : tip.number;
  // Revisit recent head blocks after an empty scan. Late expiry results are still evidence.
  const next = toBlock < tip.number ? toBlock + 1n : toBlock - fromBlock > 3n ? toBlock - 3n : fromBlock;
  return { fromBlock, toBlock, advance: () => keepRecent(scanPositions, key, next) };
}

async function reactiveProof(origin: Origin, config: NonNullable<typeof deployment>['lasna']) {
  const cached = reactiveReceipts.get(origin.hash);
  if (cached) return cached;
  const range = await evidenceRange(lasnaClient, config.startBlock, origin);
  if (!range) return null;
  const { advance, ...blocks } = range;
  const [log] = await lasnaClient.getLogs({
    address: config.reactor, event: hedgeRequested, strict: true, ...blocks,
    args: { fillId: origin.fillId, originTxHash: origin.hash },
  });
  if (!log?.transactionHash || log.blockNumber === null) {
    advance();
    return null;
  }
  const block = await lasnaClient.getBlock({ blockNumber: log.blockNumber });
  const proof = { hash: log.transactionHash, timestamp: Number(block.timestamp) };
  keepRecent(reactiveReceipts, origin.hash, proof);
  return proof;
}

async function callbackProof(origin: Origin, config: NonNullable<typeof deployment>['unichain']) {
  const cached = callbackReceipts.get(origin.hash);
  if (cached) return cached;
  const range = await evidenceRange(unichainClient, config.startBlock, origin);
  if (!range) return null;
  const { advance, ...blocks } = range;
  const [log] = await unichainClient.getLogs({
    address: config.vault, event: hedgeResult, strict: true, ...blocks,
    args: { fillId: origin.fillId, originTxHash: origin.hash },
  });
  if (!log?.transactionHash || log.blockNumber === null) {
    advance();
    return null;
  }
  const block = await unichainClient.getBlock({ blockNumber: log.blockNumber });
  const proof = {
    hash: log.transactionHash,
    timestamp: Number(block.timestamp),
    outcome: log.args.outcome,
    amountBought: log.args.amountBought.toString(),
    amountSpent: log.args.amountSpent.toString(),
  };
  keepRecent(callbackReceipts, origin.hash, proof);
  return proof;
}

export async function readProof(hash: Hash) {
  if (!deployment) throw new ProofError(503, 'The FillHedge deployment is pending.');
  const origin = await readOrigin(hash, deployment.base.desk);
  if (!origin) return { origin: null, reactive: null, callback: null };

  const [reactive, callback] = await Promise.allSettled([
    reactiveProof(origin, deployment.lasna),
    callbackProof(origin, deployment.unichain),
  ]);
  const unavailable = [];
  if (reactive.status === 'rejected') unavailable.push('Reactive Lasna');
  if (callback.status === 'rejected') unavailable.push('Unichain Sepolia');
  return {
    origin,
    reactive: reactive.status === 'fulfilled' ? reactive.value : null,
    callback: callback.status === 'fulfilled' ? callback.value : null,
    unavailable,
  };
}

export { ProofError };
