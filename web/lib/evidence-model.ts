import type { Hash } from "viem";
import { readTransactionHash, type Scenario } from "./demo-model.ts";

export const trialOutcomeLabels = {
  executed: "Executed",
  expired: "Expired",
  insufficient_reserve: "Reserve too low",
  swap_rejected: "Swap refused",
  timeout: "Timed out",
  rpc_error: "RPC error",
  inconsistent_evidence: "Inconsistent receipts",
  submission_failed: "Submission failed",
  origin_reverted: "Base transaction reverted",
  missing_origin_event: "Missing fill event",
} as const;

type Outcome = keyof typeof trialOutcomeLabels;
type RecordObject = Record<string, unknown>;

export type EvidenceTrial = {
  index: number;
  scenario: Scenario;
  outcome: Outcome;
  hash: Hash | null;
  lasnaHash: Hash | null;
  callbackHash: Hash | null;
};

export type Quantiles = { count: number; p50: number | null; p95: number | null; negativeCount: number };

const legs = ["originToReactive", "reactiveToDestination", "originToDestination"] as const;
type Latency = Record<(typeof legs)[number], Quantiles>;
type FiveSeconds = { results: number; executed: number };

export type Benchmark = {
  planned: number;
  finishedAt: string | null;
  pollMs: number;
  trials: EvidenceTrial[];
  observerMs: Latency;
  blockClockSeconds: Latency;
  observerWithinFiveSeconds: FiveSeconds;
  blockClockWithinFiveSeconds: FiveSeconds;
};

export type Reprice = {
  finishedAt: string | null;
  cap: string;
  before: string | null;
  after: string | null;
  competingHash: Hash | null;
  fast: EvidenceTrial | null;
  repriced: EvidenceTrial | null;
  passed: boolean | null;
};

function object(value: unknown): RecordObject | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordObject : null;
}

function report(value: unknown): RecordObject | null {
  const data = object(value);
  return data?.mode === "live_testnet" && data.schemaVersion === 1 ? data : null;
}

function dateString(value: unknown): string | null {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

function isCount(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && min <= value && value <= max;
}

function observedHash(value: unknown): Hash | null {
  return readTransactionHash(object(value)?.transactionHash);
}

function trial(value: unknown): EvidenceTrial | null {
  const data = object(value);
  if (!data || !isCount(data.index, 1, 500)) return null;
  const { index, scenario, outcome } = data;
  if (scenario !== 0 && scenario !== 1) return null;
  if (typeof outcome !== "string" || !Object.hasOwn(trialOutcomeLabels, outcome)) return null;
  return {
    index, scenario, outcome: outcome as Outcome,
    hash: observedHash(data.base) ?? readTransactionHash(data.transactionHash),
    lasnaHash: observedHash(data.lasna),
    callbackHash: observedHash(data.unichain),
  };
}

function quantiles(value: unknown, trials: number): Quantiles | null {
  const data = object(value);
  if (!data || !isCount(data.count, 0, trials) || !isCount(data.negativeCount, 0, data.count)) return null;
  const { count, negativeCount, p50, p95 } = data;
  if (count === 0) return p50 === null && p95 === null ? { count, negativeCount, p50, p95 } : null;
  if (typeof p50 !== "number" || typeof p95 !== "number" || !Number.isFinite(p50) || !Number.isFinite(p95) || p50 > p95) return null;
  return { count, negativeCount, p50, p95 };
}

function timing(value: unknown, size: number): Latency | null {
  const data = object(value);
  const [first, second, third] = legs.map((leg) => quantiles(data?.[leg], size));
  return first && second && third ? { originToReactive: first, reactiveToDestination: second, originToDestination: third } : null;
}

function withinFive(value: unknown, count: number): FiveSeconds | null {
  const data = object(value);
  if (!data || data.trials !== count || !isCount(data.results, 0, count) || !isCount(data.executed, 0, data.results)) return null;
  return { results: data.results, executed: data.executed };
}

export function parseBenchmark(value: unknown): Benchmark | null {
  const data = report(value);
  if (!data || !isCount(data.plannedTrials, 1, 500) || !isCount(data.pollMs, 1, 300_000)) return null;
  if (!Array.isArray(data.trials) || data.trials.length === 0 || data.trials.length > data.plannedTrials) return null;
  const trials: EvidenceTrial[] = [];
  for (const row of data.trials) {
    const parsed = trial(row);
    if (!parsed || parsed.index !== trials.length + 1) return null;
    trials.push(parsed);
  }
  const summary = object(data.summary);
  const observerMs = timing(summary?.observerMs, trials.length);
  const blockClockSeconds = timing(summary?.blockClockSeconds, trials.length);
  const observerWithinFiveSeconds = withinFive(summary?.observerWithinFiveSeconds, trials.length);
  const blockClockWithinFiveSeconds = withinFive(summary?.blockClockWithinFiveSeconds, trials.length);
  if (!observerMs || !blockClockSeconds || !observerWithinFiveSeconds || !blockClockWithinFiveSeconds) return null;
  const finishedAt = dateString(data.finishedAt);
  return { planned: data.plannedTrials, pollMs: data.pollMs, finishedAt, trials, observerMs, blockClockSeconds, observerWithinFiveSeconds, blockClockWithinFiveSeconds };
}

function amount(value: unknown): string | null {
  return typeof value === "string" && /^(?:0|[1-9][0-9]{0,77})$/.test(value) ? value : null;
}

export function parseReprice(value: unknown): Reprice | null {
  const data = report(value);
  const cap = amount(data?.cap);
  if (!data || !cap || cap === "0") return null;
  const finishedAt = dateString(data.finishedAt);
  const before = amount(object(data.quoteBeforeCompetingSwap)?.amountIn);
  const after = amount(object(data.quoteAfterCompetingSwap)?.amountIn);
  const competingHash = observedHash(data.competingSwap);
  const fast = trial(data.fast);
  const repriced = trial(data.repriced);
  const passed = typeof data.passed === "boolean" ? data.passed : null;
  if (passed !== null && !finishedAt) return null;
  if (passed) {
    const activity = object(data.otherPoolActivity);
    if (!before || !after || !competingHash || fast?.outcome !== "executed" || repriced?.outcome !== "swap_rejected") return null;
    if (BigInt(before) > BigInt(cap) || BigInt(after) <= BigInt(cap) || data.beforeDeadline !== true || data.sameTerms !== true) return null;
    if (!Array.isArray(activity?.beforeCompetingSwap) || activity.beforeCompetingSwap.length ||
        !Array.isArray(activity.beforeRepricedResult) || activity.beforeRepricedResult.length) return null;
  }
  return { finishedAt, cap, before, after, competingHash, fast, repriced, passed };
}
