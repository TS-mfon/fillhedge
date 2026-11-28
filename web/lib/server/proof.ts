import { TransactionReceiptNotFoundError, parseAbiItem, parseEventLogs, type Address, type Hash } from 'viem';
import { expectsHedge, isHedgeOutcome, isMakerDecision, type ProofOrigin, type RunProof, type UnavailableNetwork } from '../demo-model.ts';
import { getMakerDeployment, type MakerDeployment } from '../maker-deployment.ts';
import { firstBlockAtOrAfter } from './blocks.ts';
import { baseClient, deployment, lasnaClient, unichainClient } from './chains.ts';

const quoteFilled = parseAbiItem('event QuoteFilled(bytes32 indexed fillId, address indexed buyer, uint8 indexed scenario, uint256 amountOut, uint256 saleProceeds, uint256 maxSpend, uint64 deadline)');
const makerQuoteFilled = parseAbiItem('event MakerQuoteFilled(bytes32 indexed fillId, address indexed maker, uint8 indexed decision, address buyer, uint256 amountOut, uint256 saleProceeds, uint256 maxSpend, uint64 deadline, uint64 revision, uint128 minimumFill)');
const hedgeRequested = parseAbiItem('event HedgeRequested(bytes32 indexed fillId, bytes32 indexed originTxHash, uint256 amountOut, uint256 maxSpend, uint64 deadline)');
const hedgeResult = parseAbiItem('event HedgeResult(bytes32 indexed fillId, bytes32 indexed originTxHash, uint8 outcome, uint256 amountBought, uint256 amountSpent)');

type ProofDeployments = { preset: MakerDeployment | null; maker: MakerDeployment | null };
const publishedDeployments: ProofDeployments = { preset: deployment, maker: getMakerDeployment() };
const sourceCache = new Map<string, ProofOrigin>();
const scanPositions = new Map<string, bigint>();
const reactiveReceipts = new Map<string, NonNullable<RunProof['reactive']>>();
const callbackReceipts = new Map<string, NonNullable<RunProof['callback']>>();

class ProofError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function logsFrom<Log extends { address: Address }>(logs: Log[], source?: Address): Log[] {
  if (!source) return [];
  const address = source.toLowerCase();
  return logs.filter((log) => log.address.toLowerCase() === address);
}

async function readOrigin(hash: Hash, networks: ProofDeployments): Promise<ProofOrigin | null> {
  const key = `${hash}/${networks.preset?.base.desk}/${networks.maker?.base.desk}/${networks.maker?.base.startBlock}`;
  const known = sourceCache.get(key);
  if (known) return known;
  const receipt = await baseClient.getTransactionReceipt({ hash }).catch((error: unknown) => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt) return null;
  if (receipt.status !== 'success') throw new ProofError(422, 'The Base transaction reverted.');

  const [preset] = parseEventLogs({
    abi: [quoteFilled],
    logs: logsFrom(receipt.logs, networks.preset?.base.desk),
    strict: true,
  });
  const makerDesk = !preset && networks.maker && receipt.blockNumber >= BigInt(networks.maker.base.startBlock)
    ? networks.maker.base.desk : undefined;
  const [maker] = parseEventLogs({ abi: [makerQuoteFilled], logs: logsFrom(receipt.logs, makerDesk), strict: true });
  const sale = preset?.args ?? maker?.args;
  if (!sale) throw new ProofError(404, 'This transaction did not fill a FillHedge quote.');

  const block = await baseClient.getBlock({ blockNumber: receipt.blockNumber });
  const timestampField = (block as { timestampMs?: unknown }).timestampMs;
  const timestampMs = typeof timestampField === 'string' && /^0x[0-9a-f]+$/i.test(timestampField)
    ? Number(BigInt(timestampField)) : undefined;
  const source = {
    hash,
    fillId: sale.fillId,
    buyer: sale.buyer,
    amountOut: sale.amountOut.toString(),
    saleProceeds: sale.saleProceeds.toString(),
    maxSpend: sale.maxSpend.toString(),
    deadline: Number(sale.deadline),
    timestamp: Number(block.timestamp),
    ...(Number.isSafeInteger(timestampMs) ? { timestampMs } : {}),
  };
  let origin: ProofOrigin;
  if (maker) {
    const { decision, revision, minimumFill } = maker.args;
    if (!isMakerDecision(decision)) throw new ProofError(422, 'The maker receipt contains an unknown hedge decision.');
    origin = { ...source, kind: 'maker', maker: maker.args.maker, decision, revision: revision.toString(), minimumFill: minimumFill.toString() };
  } else {
    const scenario = preset?.args.scenario;
    if (scenario !== 0 && scenario !== 1) throw new ProofError(422, 'The receipt contains an unknown demo scenario.');
    origin = { ...source, scenario };
  }
  keepRecent(sourceCache, key, origin);
  return origin;
}

function keepRecent<Key, Value>(cache: Map<Key, Value>, key: Key, value: Value) {
  if (cache.size >= 256) cache.clear();
  cache.set(key, value);
}

type EvidenceClient = typeof lasnaClient | typeof unichainClient;

async function evidenceRange(client: EvidenceClient, startBlock: string, origin: ProofOrigin, receiptKey: string) {
  const tip = await client.getBlock();
  const start = BigInt(startBlock);
  if (tip.number < start) return null;

  const key = `${client.chain.id}/${receiptKey}`;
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

async function reactiveProof(origin: ProofOrigin, config: MakerDeployment['lasna']) {
  const key = `${origin.hash}/${config.reactor}/${config.startBlock}`;
  const cached = reactiveReceipts.get(key);
  if (cached) return cached;
  const range = await evidenceRange(lasnaClient, config.startBlock, origin, key);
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
  keepRecent(reactiveReceipts, key, proof);
  return proof;
}

async function callbackProof(origin: ProofOrigin, config: MakerDeployment['unichain']) {
  const key = `${origin.hash}/${config.vault}/${config.startBlock}`;
  const cached = callbackReceipts.get(key);
  if (cached) return cached;
  const range = await evidenceRange(unichainClient, config.startBlock, origin, key);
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
  const { outcome } = log.args;
  if (!isHedgeOutcome(outcome)) throw new Error('The callback receipt contains an unknown outcome.');
  const block = await unichainClient.getBlock({ blockNumber: log.blockNumber });
  const proof = {
    hash: log.transactionHash,
    timestamp: Number(block.timestamp),
    outcome,
    amountBought: log.args.amountBought.toString(),
    amountSpent: log.args.amountSpent.toString(),
  };
  keepRecent(callbackReceipts, key, proof);
  return proof;
}

export async function readProof(hash: Hash, networks = publishedDeployments): Promise<RunProof> {
  if (!networks.preset && !networks.maker) throw new ProofError(503, 'The FillHedge deployment is pending.');
  const origin = await readOrigin(hash, networks);
  if (!origin) return { origin: null, reactive: null, callback: null };
  if (!expectsHedge(origin)) return { origin, reactive: null, callback: null };
  const contracts = origin.kind === 'maker' ? networks.maker : networks.preset;
  if (!contracts) throw new ProofError(503, 'The FillHedge deployment is pending.');

  const [reactive, callback] = await Promise.allSettled([
    reactiveProof(origin, contracts.lasna),
    callbackProof(origin, contracts.unichain),
  ]);
  const unavailable: UnavailableNetwork[] = [];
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
