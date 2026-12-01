import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDemoUsd, parseDemoUsd, refillRuleState, resultCopy } from "../app/refill/refill-presentation.ts";
import type { RefillResult, RefillStatus } from "../lib/refill-model.ts";

test("DemoUSD amounts keep all six decimal places without rounding", () => {
  assert.equal(parseDemoUsd("1000.010001"), 1000010001n);
  assert.equal(formatDemoUsd("1000010001"), "1,000.010001");
  for (const value of ["1.0000001", "-1", "3e2", "0", "9".repeat(79)]) {
    assert.equal(parseDemoUsd(value), null);
  }
});

test("a new or edited rule becomes active only after Lasna registers the exact Base revision", () => {
  const rule = { minimum: "25000000", target: "100000000", version: "2", updatedAtBlock: "50", enabled: true };
  const registration: RefillStatus["registration"] = { enabled: true, version: "1", fromBlock: "45" };
  assert.equal(refillRuleState(rule, registration), "activating");
  assert.equal(refillRuleState(rule, null), "activating");
  assert.equal(refillRuleState(rule, { ...registration, version: "2", fromBlock: "50" }), "active");
  assert.equal(refillRuleState({ ...rule, enabled: false }, registration), "paused");
});

test("a zero-spend result distinguishes the settled payment from the untouched reserve", () => {
  const result: RefillResult = {
    hash: `0x${"a".repeat(64)}`,
    outcome: 3, amount: "0", balanceBefore: "20000000", balanceAfter: "20000000",
    reserveAfter: "50000000", version: "1", timestamp: 1,
  };
  assert.equal(resultCopy(result).title, "Reserve too low");
  assert.match(resultCopy(result).description, /payment went through.*reserve stayed at 50 DemoUSD/i);
  assert.match(resultCopy({ ...result, outcome: 1, amount: "80000000", balanceAfter: "100000000" }).description, /moved 80 DemoUSD.*20 to 100 DemoUSD/);
});
