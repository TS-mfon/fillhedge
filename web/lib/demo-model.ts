import type { Address, Hash } from "viem";

export const USD_DECIMALS = 6;
export const ETH_DECIMALS = 18;
export const SALE_AMOUNT = 10n ** BigInt(ETH_DECIMALS);
export const SALE_PROCEEDS = 2_050n * 10n ** BigInt(USD_DECIMALS);

export const quoteScenarios = [
  { id: 0, title: "Standard buyback", cap: 2_030n * 10n ** BigInt(USD_DECIMALS) },
  { id: 1, title: "Tight spending cap", cap: 1_950n * 10n ** BigInt(USD_DECIMALS) },
] as const;

export type Scenario = (typeof quoteScenarios)[number]["id"];
export type Result = 1 | 2 | 3 | 4;

type Receipt = { hash: Hash; timestamp: number };
type UnavailableNetwork = "Reactive Lasna" | "Unichain Sepolia";

export type RunProof = {
  origin: (Receipt & {
    fillId: Hash;
    buyer: Address;
    scenario: Scenario;
    amountOut: string;
    saleProceeds: string;
    maxSpend: string;
    deadline: number;
  }) | null;
  reactive: Receipt | null;
  callback: (Receipt & { outcome: Result; amountBought: string; amountSpent: string }) | null;
  unavailable?: UnavailableNetwork[];
};

export const networkNames = { base: "Base Sepolia", lasna: "Reactive Lasna", unichain: "Unichain Sepolia" };

export const explorers = {
  base: "https://sepolia.basescan.org",
  lasna: "https://lasna.reactscan.net",
  unichain: "https://unichain-sepolia.blockscout.com",
};

export const outcomeNames = {
  1: "Hedge executed",
  2: "Quote expired",
  3: "Reserve too low",
  4: "Swap refused",
} as const;

const HASH_PATTERN = /^0x[0-9a-f]{64}$/i;
const AMOUNT_PATTERN = /^(?:0|[1-9][0-9]{0,77})$/;
const MAX_UINT256 = 2n ** 256n - 1n;
const wholeFormatter = new Intl.NumberFormat("en-US");

export function readTransactionHash(value: unknown): Hash | null {
  if (typeof value !== "string") return null;
  const hash = value.trim();
  return HASH_PATTERN.test(hash) ? (hash.toLowerCase() as Hash) : null;
}

export function isChainAddress(value: unknown): value is Address {
  return typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value) && !/^0x0{40}$/i.test(value);
}

export function displayUnits(amount: string | bigint, decimals: number): string {
  const baseUnits = BigInt(amount);
  const scale = 10n ** BigInt(decimals);
  const fraction = (baseUnits % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  const whole = wholeFormatter.format(baseUnits / scale);
  return fraction ? `${whole}.${fraction}` : whole;
}

function invalidProof(): never {
  throw new Error("The proof service returned an invalid receipt.");
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || !value || Array.isArray(value)) invalidProof();
  return value as Record<string, unknown>;
}

function epochSeconds(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000) {
    invalidProof();
  }
  return value;
}

function amount(value: unknown): string {
  if (typeof value !== "string" || !AMOUNT_PATTERN.test(value) || BigInt(value) > MAX_UINT256) invalidProof();
  return value;
}

function receipt(data: Record<string, unknown>): Receipt {
  const hash = readTransactionHash(data.hash);
  if (!hash) invalidProof();
  return { hash, timestamp: epochSeconds(data.timestamp) };
}

function originProof(data: Record<string, unknown>, requestedHash: Hash): NonNullable<RunProof["origin"]> {
  const source = receipt(data);
  const fillId = readTransactionHash(data.fillId);
  const { buyer, scenario } = data;
  if (source.hash !== requestedHash || !fillId || !isChainAddress(buyer) || (scenario !== 0 && scenario !== 1)) {
    invalidProof();
  }

  return {
    ...source,
    fillId,
    buyer,
    scenario,
    amountOut: amount(data.amountOut),
    saleProceeds: amount(data.saleProceeds),
    maxSpend: amount(data.maxSpend),
    deadline: epochSeconds(data.deadline),
  };
}

function callbackProof(data: Record<string, unknown>): NonNullable<RunProof["callback"]> {
  const { outcome } = data;
  if (outcome !== 1 && outcome !== 2 && outcome !== 3 && outcome !== 4) invalidProof();
  return { ...receipt(data), outcome, amountBought: amount(data.amountBought), amountSpent: amount(data.amountSpent) };
}

export function parseProof(value: unknown, requestedHash: Hash): RunProof {
  const data = record(value);
  const unavailable = data.unavailable;
  if (unavailable !== undefined && (!Array.isArray(unavailable) || !unavailable.every((network) => network === networkNames.lasna || network === networkNames.unichain))) {
    invalidProof();
  }
  return {
    origin: data.origin === null ? null : originProof(record(data.origin), requestedHash),
    reactive: data.reactive === null ? null : receipt(record(data.reactive)),
    callback: data.callback === null ? null : callbackProof(record(data.callback)),
    ...(unavailable?.length ? { unavailable } : {}),
  };
}

export type StageState = "waiting" | "awaiting" | "confirmed" | "refused" | "unavailable";

export function proofStages(proof: RunProof | null, tracking: boolean): [StageState, StageState, StageState] {
  return [
    proof?.origin ? "confirmed" : tracking ? "awaiting" : "waiting",
    waitingStage(proof?.reactive, proof?.unavailable?.includes("Reactive Lasna"), tracking && Boolean(proof?.origin)),
    proof?.callback && proof.callback.outcome !== 1
      ? "refused"
      : waitingStage(proof?.callback, proof?.unavailable?.includes("Unichain Sepolia"), tracking && Boolean(proof?.reactive)),
  ];
}

function waitingStage(receipt: Receipt | null | undefined, unavailable: boolean | undefined, waiting: boolean): StageState {
  if (receipt) return "confirmed";
  if (unavailable) return "unavailable";
  return waiting ? "awaiting" : "waiting";
}

export function shortAddress(value: Address | Hash): string {
  return `${value.slice(0, 8)}…${value.slice(-6)}`;
}
