import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../web/package.json', import.meta.url));
export const viem = require('viem');
const { privateKeyToAccount } = require('viem/accounts');

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const chainIds = { base: 84532, lasna: 5318007, unichain: 1301 };
export const reactiveSystem = '0x8888888888888888888888888888888888888888';
export const infra = {
  callbackProxy: viem.getAddress('0x775c9B990ADe401060B78D0e98684eEf8d2466C1'),
  factory: viem.getAddress('0x1F98431c8aD98523631AE4a59f267346ea31F984'),
  quoter: viem.getAddress('0x6Dd37329A1A225a6Fca658265D460423DCafBF89'),
  router: viem.getAddress('0xd1AAE39293221B77B0C71fBD6dCb7Ea29Bb5B166'),
  positionManager: viem.getAddress('0xB7F724d6dDDFd008eFf5cc2834edDE5F9eF0d075'),
};

const rpcSettings = {
  base: ['BASE_RPC_URL', 'https://sepolia.base.org', 'Base Sepolia', 'ETH'],
  lasna: ['LASNA_RPC_URL', 'https://lasna-rpc.rnk.dev/', 'Lasna', 'lREACT'],
  unichain: ['UNICHAIN_RPC_URL', 'https://sepolia.unichain.org', 'Unichain Sepolia', 'ETH'],
};

export function loadEnvironment() {
  try {
    process.loadEnvFile(resolve(root, '.env.local'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export function envPath(name, fallback) {
  return resolve(root, process.env[name] || fallback);
}

export function envInteger(name, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  const raw = process.env[name] ?? String(fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function envAmount(name, fallback, decimals) {
  const raw = process.env[name] ?? fallback;
  const decimal = new RegExp(`^\\d+(?:\\.\\d{1,${decimals}})?$`);
  if (!decimal.test(raw)) throw new Error(`${name} must be a nonnegative decimal with up to ${decimals} fractional digits`);
  const amount = viem.parseUnits(raw, decimals);
  if (amount > viem.maxUint256) throw new Error(`${name} exceeds uint256`);
  return amount;
}

export function signingAccount(name, optional = false) {
  const key = process.env[name];
  if (!key && optional) return;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key ?? '')) throw new Error(`${name} must contain a 0x-prefixed 32-byte testnet private key`);
  return privateKeyToAccount(key);
}

export function makeNetworks() {
  return Object.fromEntries(Object.entries(rpcSettings).map(([key, [variable, fallback, name, symbol]]) => {
    let url;
    try {
      url = new URL(process.env[variable] || fallback);
    } catch {
      throw new Error(`${variable} must be an HTTPS URL`);
    }
    if (url.protocol !== 'https:') throw new Error(`${variable} must be an HTTPS URL`);
    const nativeCurrency = { name: symbol, symbol, decimals: 18 };
    const chain = viem.defineChain({ id: chainIds[key], name, nativeCurrency, rpcUrls: { default: { http: [url.href] } } });
    const transport = viem.http(url.href, { timeout: 8_000, retryCount: 1, retryDelay: 300 });
    return [key, { chain, transport, public: viem.createPublicClient({ chain, transport, cacheTime: 0 }) }];
  }));
}

export async function verifyNetworks(networks) {
  await Promise.all(Object.values(networks).map(async ({ chain, public: client }) => {
    let id;
    try {
      id = await client.getChainId();
    } catch (error) {
      const code = error.walk?.((cause) => typeof cause.code === 'string')?.code;
      throw new Error(`${chain.name} RPC check failed. ${errorText(error)}${code ? ` ${code}` : ''}`);
    }
    if (id !== chain.id) throw new Error(`${chain.name} RPC returned chain ID ${id}; expected ${chain.id}`);
  }));
}

export function walletFor({ chain, transport }, account) {
  return viem.createWalletClient({ account, chain, transport });
}

export function readJson(path, optional = false) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (optional && error.code === 'ENOENT') return;
    throw error;
  }
}

export function plain(value) {
  return JSON.parse(JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item));
}

export function writeJson(path, data, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(plain(data), null, 2)}\n`, { mode });
  renameSync(temporary, path);
}

export function fileLock(path) {
  const lock = `${path}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  try {
    writeFileSync(lock, `${process.pid}\n`, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`${lock} exists; check its PID before removing a stale lock`);
    throw error;
  }
  return () => unlinkSync(lock);
}

export function contractArtifact(name) {
  const path = resolve(root, `contracts/out/${name}.sol/${name}.json`);
  const artifact = readJson(path, true);
  if (!Array.isArray(artifact?.abi) || !viem.isHex(artifact?.bytecode?.object) || artifact.bytecode.object === '0x') {
    throw new Error(`Missing deployable Forge artifact for ${name}; build in contracts/ first`);
  }
  return { abi: artifact.abi, bytecode: artifact.bytecode.object };
}

export async function requireCode(client, contracts) {
  await Promise.all(Object.entries(contracts).map(async ([name, address]) => {
    if (!viem.isAddress(address) || address === viem.zeroAddress) throw new Error(`Invalid ${name} address`);
    const code = await client.getCode({ address });
    if (!code || code === '0x') throw new Error(`${name} has no bytecode at ${address}`);
  }));
}

export function contractCall(address, abi, functionName, args = []) {
  return { to: address, data: viem.encodeFunctionData({ abi, functionName, args }) };
}

export function errorText(error) {
  return error.shortMessage || error.message || String(error);
}

export function abort(error) {
  console.error(errorText(error));
  process.exitCode = 1;
}
