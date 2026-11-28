import { setTimeout as sleep } from 'node:timers/promises';
import {
  abort, chainIds, contractArtifact, contractCall, envInteger, envPath, errorText, fileLock,
  loadEnvironment, makeNetworks, readJson, requireCode, signingAccount, verifyNetworks,
  viem, walletFor, writeJson,
} from './lib/operator.mjs';
import { oneEth, reactorAbi, tokenAbi, tokenAllowance, tokenBalance, vaultAbi } from './lib/protocol.mjs';
import { sendAndConfirm } from './lib/transactions.mjs';
import { verifyExistingPool } from './deploy-maker.mjs';

const demoUsd = 10n ** 6n;
const quantity = oneEth / 2n;
const initial = { inventory: 2n * oneEth, ask: 2_050n * demoUsd, minimum: oneEth, cap: 2_030n * demoUsd, window: 10n };
const edited = { ask: 2_060n * demoUsd, minimum: quantity, cap: 2_025n * demoUsd, window: 20n };

function readMakerManifest() {
  const path = envPath('FILLHEDGE_MAKER_DEPLOYMENTS_PATH', 'web/maker-deployments.json');
  const manifest = readJson(path, true);
  const fields = { base: ['desk', 'demoEth', 'demoUsd'], lasna: ['reactor'], unichain: ['vault', 'demoEth', 'demoUsd', 'pool'] };
  for (const [name, keys] of Object.entries(fields)) {
    const chain = manifest?.[name];
    if (chain?.chainId !== chainIds[name] || !/^\d+$/.test(chain?.startBlock ?? '') ||
      keys.some((key) => !viem.isAddress(chain[key] ?? '') || viem.isAddressEqual(chain[key], viem.zeroAddress))) {
      throw Error(`Deploy and verify the maker contracts before using ${path}`);
    }
  }
  return manifest;
}

function eventOf(abi, name) {
  const event = abi.find((item) => item.type === 'event' && item.name === name);
  if (!event) throw Error(`Compiled maker contracts have no ${name} event`);
  return event;
}

function receiptData(receipt) {
  const { transactionHash, blockNumber, blockHash, gasUsed, effectiveGasPrice } = receipt;
  return { transactionHash, blockNumber, blockHash, gasUsed, effectiveGasPrice };
}

async function quoteState(client, desk, abi, maker) {
  const getter = abi.find((item) => item.type === 'function' && item.name === 'quotes');
  if (!getter) throw Error('Compiled maker desk has no quote getter');
  const result = await client.readContract({ address: desk, abi, functionName: 'quotes', args: [maker] });
  const quote = Array.isArray(result) ? Object.fromEntries(getter.outputs.map(({ name }, index) => [name, result[index]])) : result;
  if (typeof quote?.inventory !== 'bigint' || typeof quote?.revision !== 'bigint') throw Error('Maker quote getter lacks inventory or revision');
  return quote;
}

async function approveIfNeeded(client, wallet, token, spender, amount, submit) {
  if (amount && await tokenAllowance(client, token, wallet.account.address, spender) < amount) {
    await submit(token, tokenAbi, 'approve', [spender, amount]);
  }
}

async function readAfterReceipt(load, matches, message) {
  const deadline = performance.now() + 12_000;
  do {
    const value = await load();
    if (matches(value)) return value;
    await sleep(400);
  } while (performance.now() < deadline);
  throw Error(message);
}

async function blockAnchors(networks) {
  const [lasna, unichain] = await Promise.all([networks.lasna.public.getBlockNumber(), networks.unichain.public.getBlockNumber()]);
  return { lasna, unichain };
}

async function scanHedge(networks, manifest, originTxHash, anchors) {
  const readLog = async (name, address, event) => {
    const client = networks[name].public;
    const logs = await client.getLogs({ address, event, args: { originTxHash }, fromBlock: anchors[name], toBlock: 'latest', strict: true });
    const matched = logs.filter((log) => !log.removed && log.args.originTxHash === originTxHash);
    if (matched.length > 1) throw Error(`Multiple ${name} logs matched ${originTxHash}`);
    const [log] = matched;
    if (!log) return null;
    const { args, transactionHash, blockNumber, blockHash } = log;
    const { timestamp } = await client.getBlock({ blockHash });
    return { event: args, transactionHash, blockNumber, blockHash, blockTimestamp: timestamp };
  };
  const [request, result] = await Promise.all([
    readLog('lasna', manifest.lasna.reactor, eventOf(reactorAbi, 'HedgeRequested')),
    readLog('unichain', manifest.unichain.vault, eventOf(vaultAbi, 'HedgeResult')),
  ]);
  return { request, result, checkedAt: new Date().toISOString() };
}

async function waitForHedge(networks, manifest, source, anchors, timeoutMs) {
  const deadline = performance.now() + timeoutMs;
  let observation = {};
  let lastError;
  do {
    try {
      observation = await scanHedge(networks, manifest, source.transactionHash, anchors);
      lastError = undefined;
      if (observation.request && observation.result) return observation;
    } catch (error) {
      lastError = errorText(error);
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    await sleep(Math.min(800, remaining));
  } while (performance.now() < deadline);
  return { ...observation, timeout: true, lastError };
}

async function fill({ baseClient, buyerWallet, manifest, deskAbi, maker, revision, expectedDecision, onSigned }) {
  const desk = manifest.base.desk;
  const receipt = await sendAndConfirm(baseClient, buyerWallet, contractCall(desk, deskAbi, 'fillQuote', [maker, revision, quantity]), onSigned);
  const logs = receipt.logs.filter((log) => viem.isAddressEqual(log.address, desk));
  const declared = viem.parseEventLogs({ abi: deskAbi, logs, eventName: 'MakerQuoteFilled', strict: true });
  const event = declared[0]?.args;
  if (declared.length !== 1 || event.decision !== expectedDecision || event.revision !== revision || event.amountOut !== quantity ||
      !viem.isAddressEqual(event.maker, maker) || !viem.isAddressEqual(event.buyer, buyerWallet.account.address)) {
    throw Error(`Unexpected sale event in ${receipt.transactionHash}`);
  }
  const { timestamp } = await baseClient.getBlock({ blockHash: receipt.blockHash });
  return { ...receiptData(receipt), blockTimestamp: timestamp, event };
}

async function smoke({ networks, manifest, maker, buyer, artifacts, timeoutMs, update }) {
  const baseClient = networks.base.public;
  const uniClient = networks.unichain.public;
  const makerBase = walletFor(networks.base, maker);
  const makerUni = walletFor(networks.unichain, maker);
  const buyerWallet = walletFor(networks.base, buyer);
  const deskAbi = artifacts.MakerQuoteDesk.abi;
  const makerVaultAbi = artifacts.MakerHedgeVault.abi;
  const { base, unichain } = manifest;
  const requiredUsd = (initial.ask + edited.ask) * quantity / oneEth;
  const requiredReserve = edited.cap * quantity / oneEth;
  const reserve = () => uniClient.readContract({ address: unichain.vault, abi: makerVaultAbi, functionName: 'reserves', args: [maker.address] });
  const quote = () => quoteState(baseClient, base.desk, deskAbi, maker.address);
  let setup = {};

  async function submit(label, client, wallet, address, abi, action, args) {
    const receipt = await sendAndConfirm(client, wallet, contractCall(address, abi, action, args), (hash) => update({ inFlight: { label, transactionHash: hash } }));
    setup = { ...setup, [label]: receiptData(receipt) };
    update({ setup, inFlight: null });
    return receipt;
  }

  const [buyerUsd, buyerGas, makerBaseGas, makerUniGas] = await Promise.all([
    tokenBalance(baseClient, base.demoUsd, buyer.address), baseClient.getBalance({ address: buyer.address }),
    baseClient.getBalance({ address: maker.address }), uniClient.getBalance({ address: maker.address }),
  ]);
  if (!buyerGas || !makerBaseGas || !makerUniGas || buyerUsd < requiredUsd) throw Error('Maker and buyer must have gas and the buyer needs 2,055 Base DemoUSD');

  const previous = await quote();
  const inventory = initial.inventory;
  const makerEth = () => tokenBalance(baseClient, base.demoEth, maker.address);
  if (await makerEth() < inventory) {
    const claimed = await baseClient.readContract({ address: base.desk, abi: deskAbi, functionName: 'claimedDemoEth', args: [maker.address] });
    if (!claimed) await submit('claimBaseDemoEth', baseClient, makerBase, base.desk, deskAbi, 'claimDemoEth', []);
  }
  await readAfterReceipt(makerEth, (balance) => balance >= inventory, 'Maker does not have enough DemoETH to list the smoke inventory');
  if (await reserve() < requiredReserve) await submit('claimUnichainReserve', uniClient, makerUni, unichain.vault, makerVaultAbi, 'claimDemoReserve', []);
  const startingReserve = await readAfterReceipt(reserve, (balance) => balance >= requiredReserve, 'Maker does not have enough funded Unichain reserve for the buyback cap');
  await approveIfNeeded(baseClient, makerBase, base.demoEth, base.desk, inventory,
    (...args) => submit('approveMakerDemoEth', baseClient, makerBase, ...args));
  await approveIfNeeded(baseClient, buyerWallet, base.demoUsd, base.desk, requiredUsd,
    (...args) => submit('approveBuyerDemoUsd', baseClient, buyerWallet, ...args));

  const save = (label, terms) => submit(label, baseClient, makerBase, base.desk, deskAbi, 'saveQuote', [
    terms.inventory, terms.ask, terms.minimum, terms.cap, terms.window, true,
  ]);
  await save('saveInitialRule', { ...initial, inventory });
  const saved = await readAfterReceipt(quote, (value) => value.revision === previous.revision + 1n, 'Unexpected initial quote revision');
  const fillWith = (label, revision, expectedDecision) => fill({
    baseClient, buyerWallet, manifest, deskAbi, maker: maker.address, revision, expectedDecision,
    onSigned: (transactionHash) => update({ inFlight: { label, transactionHash } }),
  });

  const skipAnchors = await blockAnchors(networks);
  const skipped = await fillWith('belowMinimum', saved.revision, 2);
  const reserveAfterSkip = await reserve();
  update({ belowMinimum: { origin: skipped, reserveBefore: startingReserve, reserveAfter: reserveAfterSkip }, inFlight: null });
  if (reserveAfterSkip !== startingReserve || skipped.event.saleProceeds !== initial.ask * quantity / oneEth) throw Error('Below-minimum fill did not preserve the maker reserve and settle the sale');
  const remaining = await readAfterReceipt(quote, (value) => value.inventory === inventory - quantity, 'Below-minimum fill did not reduce the listed inventory');

  await save('saveEditedRule', { ...edited, inventory: remaining.inventory });
  const revised = await readAfterReceipt(quote, (value) => value.revision === saved.revision + 1n, 'Unexpected edited quote revision');
  const buybackAnchors = await blockAnchors(networks);
  const buybackBalance = () => tokenBalance(uniClient, unichain.demoEth, maker.address);
  const beforeBuyback = await buybackBalance();
  const executed = await fillWith('editedTrigger', revised.revision, 1);
  update({ editedTrigger: { origin: executed }, inFlight: null });
  const observed = await waitForHedge(networks, manifest, executed, buybackAnchors, timeoutMs);
  const request = observed.request?.event;
  const result = observed.result?.event;
  const [skipObservation, endingReserve, endingBuyerUsd, afterBuyback] = await Promise.all([
    scanHedge(networks, manifest, skipped.transactionHash, skipAnchors), reserve(), tokenBalance(baseClient, base.demoUsd, buyer.address),
    result?.outcome === 1 ? readAfterReceipt(buybackBalance, (balance) => balance >= beforeBuyback + quantity, 'Maker did not receive the Unichain buyback') : buybackBalance(),
  ]);
  const maxSpend = executed.event.maxSpend;
  const passed = !skipObservation.request && !skipObservation.result && request?.fillId === executed.event.fillId &&
    request.amountOut === quantity && request.deadline === executed.event.deadline && request.maxSpend === maxSpend &&
    result?.fillId === executed.event.fillId && result.outcome === 1 && result.amountBought === quantity &&
    result.amountSpent > 0n && result.amountSpent <= maxSpend && reserveAfterSkip - endingReserve === result.amountSpent &&
    executed.event.saleProceeds === edited.ask * quantity / oneEth && maxSpend === requiredReserve &&
    executed.event.minimumFill === quantity && executed.event.deadline === executed.blockTimestamp + edited.window &&
    buyerUsd - endingBuyerUsd === requiredUsd && afterBuyback - beforeBuyback === quantity;
  update({
    belowMinimum: { origin: skipped, ...skipObservation, reserveBefore: startingReserve, reserveAfter: reserveAfterSkip },
    editedTrigger: { origin: executed, ...observed, reserveBefore: reserveAfterSkip, reserveAfter: endingReserve, makerDemoEthBefore: beforeBuyback, makerDemoEthAfter: afterBuyback },
    finishedAt: new Date().toISOString(), passed,
  });
  if (!passed) throw Error('Maker smoke did not observe the complete expected settlement. Inspect the output for the recorded receipts.');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: node scripts/smoke-maker.mjs\nDefault output: evidence/maker-smoke.json\nUses a funded maker signer and the separate benchmark buyer');
    return;
  }
  if (args.length) throw Error('Usage: node scripts/smoke-maker.mjs');
  loadEnvironment();
  const manifest = readMakerManifest();
  const maker = signingAccount('FILLHEDGE_MAKER_SMOKE_PRIVATE_KEY', true) ?? signingAccount('FILLHEDGE_PRIVATE_KEY');
  const buyer = signingAccount('FILLHEDGE_BENCHMARK_PRIVATE_KEY');
  if (viem.isAddressEqual(maker.address, buyer.address)) throw Error('Smoke requires distinct maker and buyer accounts');
  const timeoutMs = envInteger('FILLHEDGE_MAKER_SMOKE_TIMEOUT_MS', 60_000, 2_000, 300_000);
  const output = envPath('FILLHEDGE_MAKER_SMOKE_OUTPUT', 'evidence/maker-smoke.json');
  const unlock = fileLock(output);
  try {
    if (readJson(output, true) !== undefined) throw Error(`${output} already exists; choose a fresh smoke output path`);
    const networks = makeNetworks();
    const artifacts = Object.fromEntries(['MakerQuoteDesk', 'MakerHedgeVault'].map((name) => [name, contractArtifact(name)]));
    await verifyNetworks(networks);
    await Promise.all([
      requireCode(networks.base.public, { desk: manifest.base.desk, demoEth: manifest.base.demoEth, demoUsd: manifest.base.demoUsd }),
      requireCode(networks.lasna.public, { reactor: manifest.lasna.reactor }),
      requireCode(networks.unichain.public, { vault: manifest.unichain.vault, pool: manifest.unichain.pool }),
      verifyExistingPool(networks.unichain.public, manifest.unichain),
    ]);
    let record = { mode: 'live_testnet', schemaVersion: 1, startedAt: new Date().toISOString(), manifest, maker: maker.address, buyer: buyer.address };
    const update = (data) => {
      record = { ...record, ...data };
      writeJson(output, record);
    };
    update({});
    await smoke({ networks, manifest, maker, buyer, artifacts, timeoutMs, update });
    console.log(`Verified below-minimum sale and edited-rule buyback in ${output}`);
  } finally {
    unlock();
  }
}

main().catch(abort);
