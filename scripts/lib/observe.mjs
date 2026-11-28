import { setTimeout as sleep } from 'node:timers/promises';
import {
  contractCall, envInteger, errorText, makeNetworks, plain, requireCode,
  signingAccount, verifyNetworks, viem, walletFor,
} from './operator.mjs';
import { deskAbi, lookupPool, oneEth, readDeployments, reactorAbi, saleProceeds, tokenAbi, tokenAllowance, tokenBalance, vaultAbi } from './protocol.mjs';
import { broadcast, sendAndConfirm, signTransaction } from './transactions.mjs';
import { classifyTrial } from './results.mjs';

export async function observerContext() {
  const networks = makeNetworks();
  const deployments = readDeployments();
  const buyer = signingAccount('FILLHEDGE_BENCHMARK_PRIVATE_KEY');
  const sponsor = deployments.base.sponsor ?? signingAccount('FILLHEDGE_SPONSOR_PRIVATE_KEY', true)?.address;
  if (sponsor && viem.isAddressEqual(buyer.address, sponsor)) throw new Error('Benchmark buyer must use an account distinct from the web sponsor');
  const baseWallet = walletFor(networks.base, buyer);
  const timeoutMs = envInteger('FILLHEDGE_BENCHMARK_TIMEOUT_MS', 60_000, 2_000, 300_000);
  const pollMs = envInteger('FILLHEDGE_BENCHMARK_POLL_MS', 750, 250, timeoutMs);
  await verifyNetworks(networks);
  await Promise.all([
    requireCode(networks.base.public, { desk: deployments.base.desk, demoUsd: deployments.base.demoUsd }),
    requireCode(networks.lasna.public, { reactor: deployments.lasna.reactor }),
    requireCode(networks.unichain.public, { vault: deployments.unichain.vault, pool: deployments.unichain.pool }),
  ]);
  const { demoEth, demoUsd, pool } = deployments.unichain;
  const actualPool = await lookupPool(networks.unichain.public, demoEth, demoUsd);
  if (!viem.isAddressEqual(actualPool, pool)) throw new Error('Manifest pool does not match its tokens at the V3 factory');
  return { networks, buyer, baseWallet, deployments, timeoutMs, pollMs };
}

export async function prepareOrigin(context, trialCount) {
  const { buyer, baseWallet, networks: { base: { public: client } }, deployments: { base } } = context;
  const makerAbi = viem.parseAbi(['function maker() view returns (address)']);
  const [originGas, usd, inventory, allowance, maker] = await Promise.all([
    client.getBalance({ address: buyer.address }),
    tokenBalance(client, base.demoUsd, buyer.address),
    tokenBalance(client, base.demoEth, base.desk),
    tokenAllowance(client, base.demoUsd, buyer.address, base.desk),
    client.readContract({ address: base.desk, abi: makerAbi, functionName: 'maker' }),
  ]);
  const spend = saleProceeds * BigInt(trialCount);
  if (viem.isAddressEqual(buyer.address, maker)) throw new Error('Benchmark buyer must use an account distinct from the quote desk maker');
  if (originGas === 0n) throw new Error('Benchmark buyer wallet needs Base Sepolia ETH');
  if (usd < spend) throw new Error('Benchmark buyer wallet has insufficient Base DemoUSD');
  if (inventory < oneEth * BigInt(trialCount)) throw new Error('Quote desk has insufficient Base DemoETH for the planned fills');
  if (allowance < spend) {
    const receipt = await sendAndConfirm(client, baseWallet, contractCall(base.demoUsd, tokenAbi, 'approve', [base.desk, spend]));
    console.log(`benchmark buyer approval ${receipt.transactionHash}`);
    return receipt.transactionHash;
  }
}

function stamp(started) {
  return {
    observedAt: new Date().toISOString(),
    observedAfterSubmitMs: Math.round(performance.now() - started),
  };
}

async function withBlock(client, record) {
  try {
    const block = await client.getBlock({ blockHash: record.blockHash });
    return { ...record, blockTimestamp: block.timestamp.toString() };
  } catch (error) {
    return { ...record, blockTimestamp: null, blockError: errorText(error) };
  }
}

async function observe(client, find, started, timeoutMs, pollMs, signal) {
  let polls = 0;
  let errors = 0;
  let lastRpcError;
  do {
    if (signal.aborted) return { status: 'not_applicable', polls, errors };
    polls++;
    try {
      const record = await find();
      if (record) return withBlock(client, { ...record, ...stamp(started), polls, errors });
    } catch (error) {
      errors++;
      lastRpcError = errorText(error);
    }
    const remaining = timeoutMs - (performance.now() - started);
    if (remaining <= 0) break;
    try {
      await sleep(Math.min(remaining, pollMs), undefined, { signal });
    } catch (error) {
      if (error.name !== 'AbortError') throw error;
    }
  } while (performance.now() - started < timeoutMs);
  return { status: polls === errors ? 'rpc_error' : 'timeout', polls, errors, lastRpcError };
}

function originReceipt(client, hash, desk) {
  return async () => {
    let receipt;
    try {
      receipt = await client.getTransactionReceipt({ hash });
    } catch (error) {
      if (error instanceof viem.TransactionReceiptNotFoundError) return null;
      throw error;
    }
    const { blockHash, blockNumber, transactionHash, gasUsed } = receipt;
    const metadata = { blockHash, blockNumber, transactionHash, gasUsed };
    if (receipt.status === 'reverted') return { status: 'reverted', ...metadata };
    const addressLogs = receipt.logs.filter((log) => viem.isAddressEqual(log.address, desk));
    const events = viem.parseEventLogs({ abi: deskAbi, eventName: 'QuoteFilled', logs: addressLogs, strict: true });
    if (events.length !== 1) return { status: 'missing_event', ...metadata, eventCount: events.length };
    return { status: 'observed', ...metadata, logIndex: events[0].logIndex, event: events[0].args };
  };
}

function indexedEvent(client, address, abi, fromBlock, originTxHash) {
  const [event] = abi;
  return async () => {
    const logs = await client.getLogs({ address, event, args: { originTxHash }, fromBlock, toBlock: 'latest', strict: true });
    const log = logs.find((entry) => entry.args.originTxHash === originTxHash && !entry.removed);
    if (!log) return null;
    return {
      status: 'observed', blockHash: log.blockHash, blockNumber: log.blockNumber, transactionHash: log.transactionHash,
      logIndex: log.logIndex, event: log.args,
    };
  };
}

export async function measureTrial(ctx, index, scenario, onSubmit = () => {}) {
  const { networks, deployments, baseWallet, timeoutMs, pollMs } = ctx;
  const startedAt = new Date().toISOString();
  let signed;
  let anchors;
  try {
    anchors = await Promise.all([networks.lasna.public.getBlockNumber(), networks.unichain.public.getBlockNumber()]);
    signed = await signTransaction(baseWallet, contractCall(deployments.base.desk, deskAbi, 'fillQuote', [scenario]));
  } catch (error) {
    return { index, scenario, startedAt, outcome: 'submission_failed', error: errorText(error) };
  }
  const [lasnaFromBlock, unichainFromBlock] = anchors;
  const { transactionHash } = signed;
  const details = plain({ index, scenario, startedAt, transactionHash, scanFrom: { lasna: lasnaFromBlock, unichain: unichainFromBlock } });
  onSubmit(details);
  const submittedAt = new Date().toISOString();
  const started = performance.now();
  const controller = new AbortController();
  const watch = (chain, find) => observe(networks[chain].public, find, started, timeoutMs, pollMs, controller.signal);
  const baseReceipt = watch('base', originReceipt(networks.base.public, transactionHash, deployments.base.desk)).then((record) => {
    if (record.status === 'reverted' || record.status === 'missing_event') controller.abort();
    return record;
  });
  const lasnaEvent = watch('lasna', indexedEvent(networks.lasna.public, deployments.lasna.reactor, reactorAbi, lasnaFromBlock, transactionHash));
  const unichainEvent = watch('unichain', indexedEvent(networks.unichain.public, deployments.unichain.vault, vaultAbi, unichainFromBlock, transactionHash));
  const broadcastResult = broadcast(networks.base.public, signed).catch(errorText);
  const [base, lasna, unichain, broadcastError] = await Promise.all([baseReceipt, lasnaEvent, unichainEvent, broadcastResult]);
  const trial = plain({ ...details, submittedAt, finishedAt: new Date().toISOString(), broadcastError, base, lasna, unichain });
  const buyerOrScenarioMismatch = base.event && (!viem.isAddressEqual(base.event.buyer, ctx.buyer.address) || base.event.scenario !== scenario);
  const outcome = buyerOrScenarioMismatch ? 'inconsistent_evidence' : classifyTrial(trial);
  return { ...trial, outcome };
}
