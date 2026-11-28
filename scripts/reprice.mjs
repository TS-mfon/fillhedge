import {
  abort, contractCall, envAmount, envPath, fileLock, infra, loadEnvironment,
  plain, readJson, signingAccount, viem, walletFor, writeJson,
} from './lib/operator.mjs';
import { measureTrial, observerContext, prepareOrigin } from './lib/observe.mjs';
import { fee, poolAbi, quoteHedge, quoterAbi, routerAbi, standardCap, tokenAbi, tokenAllowance, tokenBalance } from './lib/protocol.mjs';
import { sendAndConfirm } from './lib/transactions.mjs';

async function quoteAtHead(client, pair) {
  const block = await client.getBlock({ blockTag: 'latest' });
  const amountIn = await quoteHedge(client, pair, block.number);
  return { amountIn, blockNumber: block.number, blockHash: block.hash, blockTimestamp: block.timestamp };
}

async function prepareCompetitor(client, pair, wallet, amountIn) {
  const { address } = wallet.account;
  const [native, balance, allowance] = await Promise.all([
    client.getBalance({ address }),
    tokenBalance(client, pair.demoUsd, address),
    tokenAllowance(client, pair.demoUsd, address, infra.router),
  ]);
  if (native === 0n || balance < amountIn) throw new Error('Competitor needs Unichain ETH and the configured DemoUSD swap amount');
  if (allowance >= amountIn) return;
  const approval = await sendAndConfirm(client, wallet, contractCall(pair.demoUsd, tokenAbi, 'approve', [infra.router, amountIn]));
  return approval.transactionHash;
}

async function compete(client, pair, wallet, amountIn, onSigned) {
  const { demoEth: tokenOut, demoUsd: tokenIn, pool } = pair;
  const params = { tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n };
  const { result: [expectedAmountOut] } = await client.simulateContract({
    address: infra.quoter, abi: quoterAbi, functionName: 'quoteExactInputSingle', args: [params],
  });
  const amountOutMinimum = expectedAmountOut * 99n / 100n;
  if (amountOutMinimum === 0n) throw new Error('Competing V3 swap would return zero usable DemoETH');
  const request = contractCall(infra.router, routerAbi, 'exactInputSingle', [{ ...params, recipient: wallet.account.address, amountOutMinimum }]);
  const receipt = await sendAndConfirm(client, wallet, request, onSigned);
  const logs = receipt.logs.filter((log) => viem.isAddressEqual(log.address, pool));
  const [swap] = viem.parseEventLogs({ abi: poolAbi, eventName: 'Swap', logs, strict: true });
  if (!swap) throw new Error(`Competitor transaction ${receipt.transactionHash} emitted no Swap in the FillHedge pool`);
  const usdFirst = tokenIn.toLowerCase() < tokenOut.toLowerCase();
  const usdDelta = usdFirst ? swap.args.amount0 : swap.args.amount1;
  const ethDelta = usdFirst ? swap.args.amount1 : swap.args.amount0;
  if (usdDelta !== amountIn || ethDelta >= 0n) throw new Error(`Unexpected swap direction or input in ${receipt.transactionHash}`);
  const block = await client.getBlock({ blockHash: receipt.blockHash });
  return {
    transactionHash: receipt.transactionHash, blockHash: receipt.blockHash, blockNumber: receipt.blockNumber, blockTimestamp: block.timestamp,
    logIndex: swap.logIndex, expectedAmountOut, amountIn: usdDelta, amountOut: -ethDelta, sqrtPriceX96After: swap.args.sqrtPriceX96,
  };
}

function before(left, right) {
  return left.blockNumber < right.blockNumber || (left.blockNumber === right.blockNumber && left.logIndex < right.logIndex);
}

async function otherPoolActivity(client, pair, beforeQuote, competingSwap, late) {
  const firstBlock = beforeQuote.blockNumber + 1n;
  if (competingSwap.blockNumber < firstBlock) return null;
  const resultLog = late.unichain?.blockNumber ? { blockNumber: BigInt(late.unichain.blockNumber), logIndex: late.unichain.logIndex } : null;
  if (resultLog && !before(competingSwap, resultLog)) return null;
  const events = poolAbi.filter((item) => item.type === 'event');
  const logs = await client.getLogs({ address: pair.pool, events, fromBlock: firstBlock, toBlock: resultLog?.blockNumber ?? competingSwap.blockNumber, strict: true });
  const summarize = (entries) => entries.map(({ eventName, transactionHash, blockNumber, logIndex }) => ({ eventName, transactionHash, blockNumber, logIndex }));
  return {
    beforeCompetingSwap: summarize(logs.filter((log) => before(log, competingSwap))),
    beforeRepricedResult: resultLog && summarize(logs.filter((log) => before(competingSwap, log) && before(log, resultLog))),
  };
}

async function main() {
  loadEnvironment();
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: node scripts/reprice.mjs (uses the benchmark deployment and a real V3 swap)');
    return;
  }
  if (args.length) throw new Error('Usage: node scripts/reprice.mjs [--help]');
  const amountIn = envAmount('FILLHEDGE_REPRICE_AMOUNT_IN', '400000', 6);
  if (amountIn === 0n) throw new Error('FILLHEDGE_REPRICE_AMOUNT_IN must be positive');
  const output = envPath('FILLHEDGE_REPRICE_OUTPUT', 'evidence/reprice.json');
  const unlock = fileLock(output);
  try {
    if (readJson(output, true) !== undefined) throw new Error(`${output} already exists; use a separate FILLHEDGE_REPRICE_OUTPUT for this run`);
    const ctx = await observerContext();
    const pair = ctx.deployments.unichain;
    const client = ctx.networks.unichain.public;
    const competitor = signingAccount('FILLHEDGE_PRIVATE_KEY');
    const wallet = walletFor(ctx.networks.unichain, competitor);
    const buyerApprovalTransaction = await prepareOrigin(ctx, 2);
    const competitorApprovalTransaction = await prepareCompetitor(client, pair, wallet, amountIn);
    let record = {
      mode: 'live_testnet', schemaVersion: 1, startedAt: new Date().toISOString(), deployments: ctx.deployments,
      cap: standardCap, buyer: ctx.buyer.address, competitor: competitor.address,
      buyerApprovalTransaction, competitorApprovalTransaction,
    };
    const update = (data) => { record = { ...record, ...data }; writeJson(output, record); };
    const reportSubmission = (phase) => (inFlight) => {
      update({ inFlight: { phase, ...inFlight } });
      console.log(`${phase} Base ${inFlight.transactionHash}`);
    };
    const before = await quoteAtHead(client, pair);
    update({ quoteBeforeFastFill: before });
    if (before.amountIn > standardCap) throw new Error('Starting pool quote is already above the standard cap');
    const fast = await measureTrial(ctx, 1, 0, reportSubmission('fast'));
    update({ fast, inFlight: null });
    if (fast.outcome !== 'executed') throw new Error(`Fast fill outcome was ${fast.outcome}; saved the observed trial`);

    const immediatelyBefore = await quoteAtHead(client, pair);
    update({ quoteBeforeCompetingSwap: immediatelyBefore });
    if (immediatelyBefore.amountIn > standardCap) throw new Error('Pool was already above the standard cap before the competing swap');
    const competingSwap = await compete(client, pair, wallet, amountIn, (competingSwapTransactionHash) => update({ competingSwapTransactionHash }));
    update({ competingSwap });
    console.log(`competing V3 swap ${competingSwap.transactionHash}`);
    const after = await quoteAtHead(client, pair);
    update({ quoteAfterCompetingSwap: after });
    if (after.amountIn <= standardCap) throw new Error('The competing swap did not push the exact-output quote above the standard cap');

    const late = await measureTrial(ctx, 2, 0, reportSubmission('repriced'));
    update({ repriced: late, inFlight: null });
    const activity = await otherPoolActivity(client, pair, immediatelyBefore, competingSwap, late);
    const beforeDeadline = late.unichain?.blockTimestamp != null && late.base?.event?.deadline != null &&
      BigInt(late.unichain.blockTimestamp) <= BigInt(late.base.event.deadline);
    const sameTerms = fast.base.event.amountOut === late.base?.event?.amountOut && fast.base.event.maxSpend === late.base?.event?.maxSpend;
    const uncontestedMove = activity?.beforeCompetingSwap.length === 0 && activity?.beforeRepricedResult?.length === 0;
    const passed = late.outcome === 'swap_rejected' && sameTerms && beforeDeadline && uncontestedMove;
    update({ finishedAt: new Date().toISOString(), passed, sameTerms, beforeDeadline, otherPoolActivity: activity });
    console.log(JSON.stringify(plain({ fast: fast.outcome, repriced: late.outcome, passed }), null, 2));
    if (!passed) throw new Error(`Reprice outcome was ${late.outcome}; complete evidence is in ${output}`);
    console.log(`Live reprice evidence written to ${output}`);
  } finally {
    unlock();
  }
}

main().catch(abort);
