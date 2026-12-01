import { getAddress, isAddress, isAddressEqual, parseAbi, parseAbiItem, zeroAddress, type Address, type Hash } from 'viem';
import manifest from '../refill-deployments.json' with { type: 'json' };

export const REFILL_DECIMALS = 6;
export const DEMO_PAYMENT = 80_000_000n;
export const DEMO_MINIMUM = 25_000_000n;
export const DEMO_TARGET = 100_000_000n;
export const FAUCET_AMOUNT = 250_000_000n;

export const refillVaultAbi = parseAbi([
  'function rules(address) view returns (uint256 minimum, uint256 target, uint256 version, uint256 updatedAtBlock, bool enabled)',
  'function reserves(address) view returns (uint256)',
  'function faucetBalance() view returns (uint256)',
  'function faucetClaimed(address) view returns (bool)',
  'function configure(uint256 minimum, uint256 target, bool enabled)',
  'function deposit(uint256 amount)',
  'function withdraw(uint256 amount)',
  'function claimDemoUsd()',
]);

export const refillReactorAbi = parseAbi([
  'function registrations(address) view returns (uint256 version, uint256 fromBlock, bool enabled)',
]);

export const refillTransferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
export const refillRequestedEvent = parseAbiItem('event RefillRequested(bytes32 indexed originTxHash, uint256 indexed originLogIndex, address indexed wallet, uint256 originBlock, uint256 version)');
export const refillResultEvent = parseAbiItem('event RefillResult(bytes32 indexed originTxHash, uint256 indexed originLogIndex, address indexed wallet, uint8 outcome, uint256 balanceBefore, uint256 balanceAfter, uint256 reserveAfter, uint256 amount, uint256 version)');

export type RefillDeployment = {
  base: { chainId: 84532; token: Address; vault: Address; startBlock: string; callbackProxy: Address };
  lasna: { chainId: 5318007; reactor: Address; startBlock: string; system: Address };
  demo: { wallet: Address; recipient: Address; maxNonce: number };
};

export type RefillRule<Unit = string> = { minimum: Unit; target: Unit; version: Unit; updatedAtBlock: Unit; enabled: boolean };
export type RefillRegistration<Unit = string> = { version: Unit; fromBlock: Unit; enabled: boolean };

export type RefillStatus = {
  wallet: Address;
  balance: string;
  nativeBalance: string;
  reserve: string;
  allowance: string;
  faucetBalance: string;
  faucetClaimed: boolean;
  rule: RefillRule;
  registration: RefillRegistration | null;
};

export type RefillDemoAvailability = { available: true } | { available: false; reason: string };
export type RefillOutcome = 1 | 2 | 3 | 4;
export type RefillOrigin = { hash: Hash; wallet: Address; recipient: Address; amount: string; logIndex: number; blockNumber: string; timestamp: number };
export type RefillRequest = { hash: Hash; version: string; timestamp: number };
export type RefillResult = {
  hash: Hash; outcome: RefillOutcome; balanceBefore: string; balanceAfter: string; reserveAfter: string;
  amount: string; version: string; timestamp: number;
};
export type RefillProof = {
  origin: RefillOrigin | null;
  request: RefillRequest | null;
  result: RefillResult | null;
  unavailable?: ('Reactive Lasna' | 'Base Sepolia')[];
};

export function isRefillOutcome(value: number): value is RefillOutcome {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

export function readRefillAddress(value: unknown): Address | null {
  return typeof value === 'string' && isAddress(value, { strict: false }) && !isAddressEqual(value, zeroAddress)
    ? getAddress(value) : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStartBlock(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d*$/.test(value);
}

export function getRefillDeployment(value: unknown = manifest): RefillDeployment | null {
  if (!isObject(value) || !isObject(value.base) || !isObject(value.lasna) || !isObject(value.demo)) return null;
  const { base, lasna, demo } = value;
  if (base.chainId !== 84532 || lasna.chainId !== 5318007 || !isStartBlock(base.startBlock) || !isStartBlock(lasna.startBlock)) return null;
  const token = readRefillAddress(base.token);
  const vault = readRefillAddress(base.vault);
  const callbackProxy = readRefillAddress(base.callbackProxy);
  const reactor = readRefillAddress(lasna.reactor);
  const system = readRefillAddress(lasna.system);
  const wallet = readRefillAddress(demo.wallet);
  const recipient = readRefillAddress(demo.recipient);
  if (!token || !vault || !callbackProxy || !reactor || !system || !wallet || !recipient) return null;
  if ([wallet, vault, token].some((address) => isAddressEqual(recipient, address))) return null;
  if (typeof demo.maxNonce !== 'number' || !Number.isSafeInteger(demo.maxNonce) || demo.maxNonce < 1) return null;
  return {
    base: { chainId: 84532, token, vault, startBlock: base.startBlock, callbackProxy },
    lasna: { chainId: 5318007, reactor, startBlock: lasna.startBlock, system },
    demo: { wallet, recipient, maxNonce: demo.maxNonce },
  };
}
