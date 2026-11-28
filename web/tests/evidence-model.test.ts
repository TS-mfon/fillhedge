import assert from "node:assert/strict";
import test from "node:test";
import { parseBenchmark, parseReprice } from "../lib/evidence-model.ts";
import { receiptEconomics } from "../lib/receipt-economics.ts";
import { parseProof } from "../lib/demo-model.ts";

const hash = (byte: string) => `0x${byte.repeat(64)}` as const;
const origin = {
  hash: hash("1"), fillId: hash("2"), buyer: `0x${"a".repeat(40)}`, scenario: 0,
  amountOut: "1000000000000000000", saleProceeds: "2050000000", maxSpend: "2030000000",
  deadline: 1060, timestamp: 1000,
};
const base = { status: "observed", transactionHash: origin.hash };
const benchmarks = {
  mode: "live_testnet", schemaVersion: 1, plannedTrials: 4, finishedAt: null, pollMs: 750,
  trials: [
    { index: 1, scenario: 0, outcome: "executed", base },
    { index: 2, scenario: 0, outcome: "swap_rejected", base },
    { index: 3, scenario: 0, outcome: "timeout", base },
  ],
  summary: {
    observerMs: {
      originToReactive: { count: 2, p50: 87, p95: 890, negativeCount: 0 },
      reactiveToDestination: { count: 2, p50: 500, p95: 1800, negativeCount: 0 },
      originToDestination: { count: 2, p50: 587, p95: 2690, negativeCount: 0 },
    },
    blockClockSeconds: {
      originToReactive: { count: 2, p50: -1, p95: 1, negativeCount: 1 },
      reactiveToDestination: { count: 2, p50: 1, p95: 2, negativeCount: 0 },
      originToDestination: { count: 2, p50: 0, p95: 3, negativeCount: 0 },
    },
    observerWithinFiveSeconds: { trials: 3, results: 2, executed: 1 },
    blockClockWithinFiveSeconds: { trials: 3, results: 2, executed: 1 },
  },
};

test("benchmark keeps timed-out trials in its total and preserves both clocks", () => {
  const captured = parseBenchmark(benchmarks);
  assert.equal(captured?.planned, 4);
  assert.equal(captured?.trials.length, 3);
  assert.equal(captured?.observerWithinFiveSeconds.executed, 1);
  assert.equal(captured?.blockClockSeconds.originToReactive.p50, -1);
  assert.equal(captured?.observerMs.originToDestination.p95, 2690);
  assert.equal(captured?.trials[1].outcome, "swap_rejected");
  assert.equal(captured?.trials[2].hash, origin.hash);
  assert.equal(parseBenchmark({ ...benchmarks, mode: "simulation" }), null);
  assert.equal(parseBenchmark({ ...benchmarks, plannedTrials: 1 }), null);
});

test("repricing keeps decimal strings without treating incomplete measurements as a pass", () => {
  const common = { mode: "live_testnet", schemaVersion: 1, cap: "2030000000", quoteBeforeCompetingSwap: { amountIn: "2010000000" } };
  assert.equal(parseReprice(common)?.passed, null);
  assert.equal(parseReprice({ ...common, cap: "-1" }), null);
  assert.equal(parseReprice({ ...common, passed: true }), null);

  const captured = parseReprice({
    ...common,
    finishedAt: "2026-11-28T12:00:00.000Z",
    quoteAfterCompetingSwap: { amountIn: "2090000000" },
    competingSwap: { transactionHash: hash("3") },
    fast: benchmarks.trials[0], repriced: benchmarks.trials[1],
    passed: true, beforeDeadline: true, sameTerms: true,
    otherPoolActivity: { beforeCompetingSwap: [], beforeRepricedResult: [] },
  });
  assert.equal(captured?.passed, true);
  assert.equal(captured?.competingHash, hash("3"));
  assert.equal(captured?.after, "2090000000");
});

test("receipt economics retain open exposure when pending or refused and show the executed spread", () => {
  const source = { origin, reactive: null, callback: null };
  assert.deepEqual(receiptEconomics(parseProof(source, origin.hash)), {
    sold: "1", bought: null, exposure: "1", spread: null,
  });
  const result = { hash: hash("4"), timestamp: 1005 };
  assert.deepEqual(receiptEconomics(parseProof({ ...source, callback: { ...result, outcome: 4, amountBought: "0", amountSpent: "0" } }, origin.hash)), {
    sold: "1", bought: "0", exposure: "1", spread: null,
  });
  assert.deepEqual(receiptEconomics(parseProof({ ...source, callback: { ...result, outcome: 1, amountBought: origin.amountOut, amountSpent: "2000123456" } }, origin.hash)), {
    sold: "1", bought: "1", exposure: "0", spread: "49.876544",
  });
});
