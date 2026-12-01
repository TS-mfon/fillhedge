import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  abort, contractArtifact, contractCall, envInteger, fileLock, root, signingAccount, verifyNetworks, viem, walletFor,
  writeJson,
} from './lib/operator.mjs';
import { tokenBalance } from './lib/protocol.mjs';
import {
  demo, loadRefillEnvironment, makeRefillNetworks, paymentEvent, refillAccounts, refillTokenAbi, usd,
  validateRefillManifest, verifyRefillOutcome, waitForRegistration, waitUntil,
} from './lib/refill.mjs';
import { deploymentJournal } from './lib/transactions.mjs';

const journalPath = resolve(root, '.fillhedge-deployment-refill-smoke.json');
const outputPath = resolve(root, 'web/public/evidence/refill-smoke.json');
const visitorRule = { minimum: 50n * usd, target: 125n * usd, reserve: 160n * usd };

function getEvent(abi, name) {
  const event = abi.find((item) => item.type === 'event' && item.name === name);
  if (!event) throw Error(`Compiled Wallet Refill contracts have no ${name} event`);
  return event;
}

async function matchLog(client, address, event, origin, fromBlock) {
  const args = { originTxHash: origin.transactionHash, originLogIndex: BigInt(origin.logIndex), wallet: origin.args.from };
  const logs = await client.getLogs({ address, event, args, fromBlock, toBlock: 'latest', strict: true });
  const matches = logs.filter((log) => !log.removed && log.args.originTxHash === args.originTxHash &&
    log.args.originLogIndex === args.originLogIndex && viem.isAddressEqual(log.args.wallet, args.wallet));
  if (matches.length > 1) throw Error(`Multiple ${event.name} logs for ${args.originTxHash}, index ${args.originLogIndex}`);
  return matches[0];
}

async function timestamp(client, blockHash) {
  return Number((await client.getBlock({ blockHash })).timestamp);
}

async function verifyPayment(ctx, origin, expected) {
  const { base, lasna, manifest, artifacts, scanFrom, timeoutMs } = ctx;
  const findRequest = () => matchLog(lasna, manifest.lasna.reactor, getEvent(artifacts.reactor, 'RefillRequested'), origin, scanFrom);
  const findResult = () => matchLog(base, manifest.base.vault, getEvent(artifacts.vault, 'RefillResult'), origin, origin.blockNumber);
  const [request, result] = await Promise.all([
    waitUntil(findRequest, `Lasna request for ${origin.transactionHash}`, timeoutMs),
    waitUntil(findResult, `Base refill result for ${origin.transactionHash}`, timeoutMs),
  ]);
  const [requestReceipt, resultReceipt, originTime, requestTime, resultTime] = await Promise.all([
    lasna.getTransactionReceipt({ hash: request.transactionHash }), base.getTransactionReceipt({ hash: result.transactionHash }),
    timestamp(base, origin.blockHash), timestamp(lasna, request.blockHash), timestamp(base, result.blockHash),
  ]);
  if (requestReceipt.status !== 'success' || resultReceipt.status !== 'success') throw Error('A refill receipt reverted');
  verifyRefillOutcome({ origin, request, result, logs: resultReceipt.logs, token: manifest.base.token, vault: manifest.base.vault }, expected);
  const { outcome, balanceBefore, balanceAfter, reserveAfter, amount, version } = result.args;
  return {
    origin: {
      hash: origin.transactionHash, wallet: origin.args.from, recipient: origin.args.to, amount: origin.args.value,
      logIndex: origin.logIndex, blockNumber: origin.blockNumber, timestamp: originTime,
    },
    request: { hash: request.transactionHash, version: request.args.version, timestamp: requestTime },
    result: { hash: result.transactionHash, outcome, balanceBefore, balanceAfter, reserveAfter, amount, version, timestamp: resultTime },
  };
}

function paymentRequest(ctx, amount) {
  return contractCall(ctx.manifest.base.token, refillTokenAbi, 'transfer', [ctx.manifest.demo.recipient, amount]);
}

async function pay(ctx, label, wallet, amount, expected, ceiling) {
  const { manifest, base, journal } = ctx;
  const address = wallet.account.address;
  const previous = journal.state.steps[label];
  const request = paymentRequest(ctx, amount);
  let send = request;
  if (ceiling !== undefined && previous?.status !== 'success') {
    const [nonce, pending] = await Promise.all([
      base.getTransactionCount({ address, blockTag: 'latest' }), base.getTransactionCount({ address, blockTag: 'pending' }),
    ]);
    if (nonce !== pending || pending >= ceiling) throw Error('Sponsored smoke payment exceeds the nonce budget or has a pending payment');
    send = { ...request, nonce };
  }
  const step = await journal.submit(label, 'base', wallet, send);
  const receipt = await base.getTransactionReceipt({ hash: step.transactionHash });
  const origin = paymentEvent(receipt, manifest.base.token, address, manifest.demo.recipient, amount);
  const proof = await verifyPayment(ctx, origin, expected);
  console.log(`Verified ${label} ${proof.origin.hash} → ${proof.request.hash} → ${proof.result.hash}`);
  return proof;
}

async function readRule(ctx, address) {
  const { base, manifest, artifacts } = ctx;
  return base.readContract({ address: manifest.base.vault, abi: artifacts.vault, functionName: 'rules', args: [address] });
}

async function checkWallet(ctx, wallet, expectedBalance, expectedReserve) {
  const { base, manifest, artifacts } = ctx;
  const [balance, reserve] = await Promise.all([
    tokenBalance(base, manifest.base.token, wallet),
    base.readContract({ address: manifest.base.vault, abi: artifacts.vault, functionName: 'reserves', args: [wallet] }),
  ]);
  if (balance !== expectedBalance || reserve !== expectedReserve) throw Error(`Unexpected wallet or reserve balance for ${wallet}`);
}

async function watchWallet(ctx, address, minimum, target) {
  const [liveMinimum, liveTarget, version, updatedAtBlock, enabled] = await readRule(ctx, address);
  if (!enabled || liveMinimum !== minimum || liveTarget !== target) throw Error(`Unexpected live refill rule for ${address}`);
  await waitForRegistration(ctx.lasna, ctx.manifest.lasna.reactor, ctx.artifacts.reactor, address, version, updatedAtBlock, ctx.timeoutMs);
  return version;
}

async function verifySponsor(ctx, wallet) {
  const address = wallet.account.address;
  const { demo: sponsor, fundingAtVerification } = ctx.manifest;
  const version = await watchWallet(ctx, address, demo.minimum, demo.target);
  const reserveBefore = BigInt(fundingAtVerification.reserveBalance);
  const reserveAfter = reserveBefore - demo.payment;
  if (ctx.journal.state.steps['sponsor-payment']?.status !== 'success') await checkWallet(ctx, address, demo.target, reserveBefore);
  const proof = await pay(ctx, 'sponsor-payment', wallet, demo.payment, {
    version, outcome: 1, balanceBefore: demo.target - demo.payment, balanceAfter: demo.target, reserveAfter, amount: demo.payment,
  }, sponsor.maxNonce);
  await checkWallet(ctx, address, demo.target, reserveAfter);
  return proof;
}

async function setupVisitor(ctx, wallet) {
  const { manifest, journal, artifacts } = ctx;
  const address = wallet.account.address;
  const { token, vault } = manifest.base;
  const submit = (name, request) => journal.submit(name, 'base', wallet, request);
  const vaultCall = (name, args) => contractCall(vault, artifacts.vault, name, args);
  await submit('visitor-claim-demo-usd', vaultCall('claimDemoUsd', []));
  await submit('visitor-approve-demo-usd', contractCall(token, refillTokenAbi, 'approve', [vault, visitorRule.reserve]));
  await submit('visitor-deposit-reserve', vaultCall('deposit', [visitorRule.reserve]));
  await submit('visitor-configure-rule', vaultCall('configure', [visitorRule.minimum, visitorRule.target, true]));
  if (!journal.state.steps['visitor-payment-at-minimum']) await checkWallet(ctx, address, demo.claim - visitorRule.reserve, visitorRule.reserve);
  return watchWallet(ctx, address, visitorRule.minimum, visitorRule.target);
}

async function verifyVisitor(ctx, wallet) {
  const version = await setupVisitor(ctx, wallet);
  const atMinimum = await pay(ctx, 'visitor-payment-at-minimum', wallet, 40n * usd, {
    version, outcome: 2, balanceBefore: 50n * usd, balanceAfter: 50n * usd, reserveAfter: 160n * usd, amount: 0n,
  });
  const refilled = await pay(ctx, 'visitor-payment-below-minimum', wallet, 25n * usd, {
    version, outcome: 1, balanceBefore: 25n * usd, balanceAfter: 125n * usd, reserveAfter: 60n * usd, amount: 100n * usd,
  });
  const insufficientReserve = await pay(ctx, 'visitor-payment-insufficient-reserve', wallet, 100n * usd, {
    version, outcome: 3, balanceBefore: 25n * usd, balanceAfter: 25n * usd, reserveAfter: 60n * usd, amount: 0n,
  });
  await checkWallet(ctx, wallet.account.address, 25n * usd, 60n * usd);
  return { rule: visitorRule, atMinimum, refilled, insufficientReserve };
}

export async function runRefillSmoke({ networks = makeRefillNetworks() } = {}) {
  const manifest = validateRefillManifest(resolve(root, 'web/refill-deployments.json'));
  const sponsor = signingAccount(refillAccounts.sponsor);
  const visitor = signingAccount(refillAccounts.visitor);
  if (!viem.isAddressEqual(sponsor.address, manifest.demo.wallet) ||
      [sponsor.address, manifest.demo.recipient].some((address) => viem.isAddressEqual(address, visitor.address))) {
    throw Error('Smoke signers do not match the deployment sponsor and a separate visitor');
  }
  await verifyNetworks(networks);
  const artifacts = { vault: contractArtifact('WalletRefillVault').abi, reactor: contractArtifact('WalletRefillReactor').abi };
  const unlock = fileLock(journalPath);
  try {
    const journal = deploymentJournal(journalPath, { manifest, visitor: visitor.address }, networks);
    await journal.recover();
    const { public: base } = networks.base;
    const { public: lasna } = networks.lasna;
    const scanFrom = typeof journal.state.manifest?.lasnaBlock === 'string' ? BigInt(journal.state.manifest.lasnaBlock) : await lasna.getBlockNumber();
    if (!journal.state.manifest) journal.complete({ lasnaBlock: scanFrom });
    const timeoutMs = envInteger('FILLHEDGE_REFILL_SMOKE_TIMEOUT_MS', 180_000, 10_000, 600_000);
    const ctx = { base, lasna, artifacts, manifest, journal, scanFrom, timeoutMs };
    const smoke = {
      base: manifest.base, lasna: manifest.lasna,
      sponsor: await verifySponsor(ctx, walletFor(networks.base, sponsor)),
      visitor: await verifyVisitor(ctx, walletFor(networks.base, visitor)),
    };
    writeJson(outputPath, smoke);
    console.log(`Verified successful and zero-spend Wallet Refill receipts in ${outputPath}`);
    return smoke;
  } finally {
    unlock();
  }
}

async function main() {
  const [option, ...rest] = process.argv.slice(2);
  const usage = 'Usage: node scripts/smoke-refill.mjs';
  if (option === '--help' && rest.length === 0) return console.log(usage);
  if (option) throw Error(usage);
  loadRefillEnvironment();
  return runRefillSmoke();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(abort);
