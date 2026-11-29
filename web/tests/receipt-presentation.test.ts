import assert from "node:assert/strict";
import test from "node:test";
import type { Hash } from "viem";
import { parseProof } from "../lib/demo-model.ts";
import { readReceiptReference, receiptSharePath, runResult, saleConfirmationIssue } from "../lib/receipt-presentation.ts";

const hash = `0x${"01".repeat(32)}` as Hash;
const buyer = `0x${"04".repeat(20)}`;
const origin = {
  hash, scenario: 1, buyer, fillId: `0x${"02".repeat(32)}`, amountOut: "1000000000000000000", saleProceeds: "2050000000",
  maxSpend: "1950000000", deadline: 1700000010, timestamp: 1700000000,
};
const callback = { hash: `0x${"03".repeat(32)}`, timestamp: 1700000009 };
const maker = { ...origin, kind: "maker", maker: `0x${"05".repeat(20)}`, decision: 1, revision: "3", minimumFill: "1000000000000000000" };

test("a reverted sale stops looking pending and later errors preserve a confirmed sale", () => {
  assert.equal(saleConfirmationIssue(null, "The Base transaction reverted."), "Sale failed");
  assert.equal(saleConfirmationIssue(null, "RPC unavailable"), "Couldn’t confirm sale");
  const confirmed = parseProof({ origin, reactive: null, callback: null }, hash);
  assert.equal(saleConfirmationIssue(confirmed, "RPC unavailable"), null);
});

test("the demo displays actual spend and spread for a confirmed buyback", () => {
  const proof = parseProof({ origin: { ...origin, scenario: 0, maxSpend: "2030000000" }, reactive: null,
    callback: { ...callback, outcome: 1, amountBought: origin.amountOut, amountSpent: "2007021446" } }, hash);
  const result = runResult(proof, 1700000080);
  assert.equal(result?.status, "Buyback completed");
  assert.deepEqual(result?.amounts, { sold: "1 DemoETH", received: "2,050 DemoUSD", spent: "2,007.021446 DemoUSD" });
  assert.equal(result?.spread, "+42.978554 DemoUSD");
  assert.equal(result?.remaining, null);
});

test("a refusal preserves the sale and shows zero spend and outstanding inventory", () => {
  const proof = parseProof({ origin, reactive: null, callback: { ...callback, outcome: 4, amountBought: "0", amountSpent: "0" } }, hash);
  const result = runResult(proof, 1700000080);
  assert.equal(result?.status, "Swap refused");
  assert.match(result?.explanation ?? "", /1,950 DemoUSD spending limit/);
  assert.deepEqual(result?.amounts, { sold: "1 DemoETH", received: "2,050 DemoUSD", spent: "0 DemoUSD" });
  assert.equal(result?.remaining, "1 DemoETH");
  assert.equal(result?.spread, null);
});

test("a delayed receipt stays unconfirmed until a recorded expiration arrives", () => {
  const proof = parseProof({ origin, reactive: null, callback: null }, hash);
  assert.equal(runResult(proof, origin.deadline + 59)?.status, "Buyback pending");
  assert.equal(runResult(proof, origin.deadline + 60)?.status, "Delivery unconfirmed");
  assert.equal(runResult(proof, origin.deadline + 60)?.amounts?.spent, "Pending");
  const confirmed = parseProof({ origin, reactive: null, callback: { ...callback, outcome: 2, amountBought: "0", amountSpent: "0" } }, hash);
  assert.equal(runResult(confirmed, origin.deadline + 60)?.status, "Buyback expired");
});

test("receipt-proven skips and reserve failures show separate reasons", () => {
  for (const decision of [0, 2]) {
    const proof = parseProof({ origin: { ...maker, decision }, reactive: null, callback: null }, hash);
    const result = runResult(proof, origin.deadline + 60);
    assert.equal(result?.status, "Buyback skipped");
    assert.match(result?.explanation ?? "", decision === 0 ? /turned off/ : /below the minimum/);
    assert.equal(result?.amounts?.spent, "0 DemoUSD");
  }
  const proof = parseProof({ origin: maker, reactive: null, callback: { ...callback, outcome: 3, amountBought: "0", amountSpent: "0" } }, hash);
  assert.equal(runResult(proof, origin.deadline + 60)?.status, "Reserve too low");
});

test("a same-wallet test shows its actual spend without sale economics", () => {
  const proof = parseProof({ origin: { ...maker, maker: buyer }, reactive: null,
    callback: { ...callback, outcome: 1, amountBought: origin.amountOut, amountSpent: "1899876543" } }, hash);
  const result = runResult(proof, 1700000080);
  assert.equal(result?.title, "Test buyback completed");
  assert.match(result?.explanation ?? "", /1,899.876543 DemoUSD/);
  assert.equal(result?.amounts, null);
  assert.equal(result?.spread, null);
  assert.equal(result?.remaining, null);
});

test("shared receipt links retain the Base hash and older evidenced paths resolve", () => {
  for (const path of ["/app", "/evidence", "/activity"] as const) {
    const relative = receiptSharePath(path, hash);
    assert.equal(relative, `${path}?tx=${hash}`);
    assert.equal(readReceiptReference(relative, "https://fillhedge.vercel.app"), hash);
  }
  assert.equal(readReceiptReference(hash, "https://fillhedge.vercel.app"), hash);
  assert.equal(readReceiptReference(`https://fillhedge.vercel.app/activity?tx=${hash}`, "https://preview.vercel.app"), hash);
  assert.equal(readReceiptReference(`https://sepolia.basescan.org/tx/${hash}`, "https://fillhedge.vercel.app"), hash);
  assert.equal(readReceiptReference(`https://untrusted.example/activity?tx=${hash}`, "https://fillhedge.vercel.app"), null);
});
