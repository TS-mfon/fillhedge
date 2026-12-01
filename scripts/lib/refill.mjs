import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chainIds, loadEnvironment, makeNetworks, reactiveSystem, readJson, root, signingAccount, viem } from './operator.mjs';
import { tokenAbi } from './protocol.mjs';

const require = createRequire(new URL('../../web/package.json', import.meta.url));
const { generatePrivateKey } = require('viem/accounts');

export const usd = 10n ** 6n;
export const refillProxy = viem.getAddress('0x476F44b11F5C942c58f4c8E3d0300E5710743585');
export const demo = { minimum: 25n * usd, target: 100n * usd, payment: 80n * usd, claim: 250n * usd };
export const refillAccounts = { sponsor: 'FILLHEDGE_REFILL_SPONSOR_PRIVATE_KEY', visitor: 'FILLHEDGE_REFILL_VISITOR_PRIVATE_KEY' };
export const refillTokenAbi = [
  ...tokenAbi,
  ...viem.parseAbi([
    'function issuer() view returns (address)',
    'function decimals() view returns (uint8)',
    'function transfer(address to, uint256 amount) returns (bool)',
    'event Transfer(address indexed from, address indexed to, uint256 value)',
  ]),
];

const walletFile = resolve(root, '.env.refill.local');
const validAddress = (value) => viem.isAddress(value ?? '') && !viem.isAddressEqual(value, viem.zeroAddress);

export function loadRefillEnvironment() {
  try {
    process.loadEnvFile(walletFile);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  loadEnvironment();
}

export function prepareRefillWallets() {
  const missing = Object.values(refillAccounts).filter((name) => !process.env[name]);
  if (missing.length) {
    const keys = missing.map((name) => [name, generatePrivateKey()]);
    const content = keys.map(([name, key]) => `${name}=${key}`).join('\n');
    writeFileSync(walletFile, `${content}\n`, { flag: 'wx', mode: 0o600 });
    for (const [name, key] of keys) process.env[name] = key;
  }
  return Object.fromEntries(Object.entries(refillAccounts).map(([role, key]) => [role, signingAccount(key).address]));
}

export function makeRefillNetworks() {
  const { base, lasna } = makeNetworks();
  return { base, lasna };
}

export function validateRefillManifest(path) {
  const manifest = readJson(path, true);
  const { base, lasna, demo: sponsor } = manifest ?? {};
  if (base?.chainId !== chainIds.base || lasna?.chainId !== chainIds.lasna ||
      !/^\d+$/.test(base.startBlock ?? '') || !/^\d+$/.test(lasna.startBlock ?? '') ||
      ![base.token, base.vault, base.callbackProxy, lasna.reactor, lasna.system, sponsor?.wallet, sponsor?.recipient].every(validAddress) ||
      !viem.isAddressEqual(base.callbackProxy, refillProxy) || !viem.isAddressEqual(lasna.system, reactiveSystem) ||
      viem.isAddressEqual(sponsor.wallet, sponsor.recipient) || !Number.isSafeInteger(sponsor.maxNonce) || sponsor.maxNonce < 1) {
    throw Error(`Deploy and verify Wallet Refill before using ${path}`);
  }
  return manifest;
}

export function sponsorBudget(configureNonce, runs) {
  const maxNonce = configureNonce + 1 + runs;
  if (!Number.isSafeInteger(configureNonce) || configureNonce < 0 || !Number.isSafeInteger(runs) || runs < 1 ||
      !Number.isSafeInteger(maxNonce)) throw Error('Invalid sponsor nonce budget');
  return { maxNonce, reserve: BigInt(runs) * demo.payment };
}

export async function waitUntil(load, description, timeoutMs) {
  const deadline = performance.now() + timeoutMs;
  let lastError;
  for (;;) {
    try {
      const result = await load();
      if (result) return result;
      lastError = undefined;
    } catch (error) {
      lastError = error;
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw Error(`Timed out waiting for ${description}`, { cause: lastError });
    await sleep(Math.min(1_000, remaining));
  }
}

export async function waitForRegistration(client, reactor, abi, wallet, version, updatedAtBlock, timeoutMs) {
  return waitUntil(async () => {
    const [registeredVersion, fromBlock, enabled] = await client.readContract({
      address: reactor, abi, functionName: 'registrations', args: [wallet],
    });
    return enabled && registeredVersion === version && fromBlock === updatedAtBlock;
  }, `Lasna to register ${wallet} rule version ${version}`, timeoutMs);
}

function transferEvents(logs, token, from, to) {
  return viem.parseEventLogs({
    abi: refillTokenAbi, logs: logs.filter((log) => viem.isAddressEqual(log.address, token)), eventName: 'Transfer', strict: true,
  }).filter((log) => viem.isAddressEqual(log.args.from, from) && (!to || viem.isAddressEqual(log.args.to, to)));
}

export function paymentEvent(receipt, token, wallet, recipient, amount) {
  const matches = transferEvents(receipt.logs, token, wallet, recipient);
  const [event] = matches;
  if (receipt.status !== 'success' || matches.length !== 1 || event.args.value !== amount || event.logIndex == null) {
    throw Error(`Expected one DemoUSD payment event in ${receipt.transactionHash}`);
  }
  return event;
}

export function verifyRefillOutcome({ origin, request, result, logs, token, vault }, expected) {
  const { from: wallet } = origin.args;
  const matchesOrigin = ({ args }) => args.originTxHash === origin.transactionHash &&
    args.originLogIndex === BigInt(origin.logIndex) && viem.isAddressEqual(args.wallet, wallet) && args.version === expected.version;
  if (![request, result].every(matchesOrigin) || request.args.originBlock !== origin.blockNumber) {
    throw Error('Refill evidence failed origin correlation');
  }
  if (Object.entries(expected).some(([field, value]) => result.args[field] !== value)) throw Error('Unexpected refill outcome on Base');
  const transfers = transferEvents(logs, token, vault);
  const [transfer] = transfers;
  const valid = expected.amount === 0n ? transfers.length === 0 : transfers.length === 1 &&
    transfer.args.value === expected.amount && viem.isAddressEqual(transfer.args.to, wallet);
  if (!valid) throw Error('Refill result did not match the vault token transfers');
}
