import assert from "node:assert/strict";
import test from "node:test";
import { displayUnits, parseProof, proofStages, quoteScenarios, readTransactionHash } from "../lib/demo-model.ts";

const originHash = `0x${"01".repeat(32)}` as const;
const fillId = `0x${"02".repeat(32)}` as const;
const reactiveHash = `0x${"03".repeat(32)}` as const;
const callbackHash = `0x${"04".repeat(32)}` as const;
const origin = {
  hash: originHash,
  fillId,
  buyer: `0x${"05".repeat(20)}`,
  scenario: 1,
  amountOut: "1000000000000000000",
  saleProceeds: "2050000000",
  maxSpend: "1950000000",
  deadline: 1700000600,
  timestamp: 1700000000,
};

test("quote scenarios preserve the same sale and different hedge caps", () => {
  assert.equal(quoteScenarios[0].cap, 2030000000n);
  assert.equal(quoteScenarios[1].cap, 1950000000n);
  assert.equal(displayUnits(quoteScenarios[0].cap, 6), "2,030");
  assert.equal(displayUnits("2000123456", 6), "2,000.123456");
  assert.equal(displayUnits(origin.amountOut, 18), "1");
});

test("transaction hashes are trimmed and validated before lookup", () => {
  assert.equal(readTransactionHash(` ${originHash} `), originHash);
  assert.equal(readTransactionHash("0x12"), null);
  assert.equal(readTransactionHash([originHash]), null);
  assert.equal(readTransactionHash(`0x${"z".repeat(64)}`), null);
});

test("the proof rail reflects pending stages without inventing receipts", () => {
  assert.deepEqual(proofStages(null, false), ["waiting", "waiting", "waiting"]);
  assert.deepEqual(proofStages(null, true), ["awaiting", "waiting", "waiting"]);
  const proof = parseProof({ origin, reactive: null, callback: null }, originHash);
  assert.deepEqual(proofStages(proof, true), ["confirmed", "awaiting", "waiting"]);
});

test("a refusal has an on-chain receipt, spends zero, and completes the trail", () => {
  const proof = parseProof({
    origin,
    reactive: { hash: reactiveHash, timestamp: 1700000010 },
    callback: { hash: callbackHash, timestamp: 1700000020, outcome: 4, amountBought: "0", amountSpent: "0" },
  }, originHash);

  assert.equal(proof.callback?.outcome, 4);
  assert.equal(proof.callback?.amountSpent, "0");
  assert.deepEqual(proofStages(proof, true), ["confirmed", "confirmed", "refused"]);
});

test("partial proof distinguishes an unavailable RPC from an unobserved receipt", () => {
  const proof = parseProof({ origin, reactive: null, callback: null, unavailable: ["Reactive Lasna"] }, originHash);
  assert.deepEqual(proofStages(proof, true), ["confirmed", "unavailable", "waiting"]);
  assert.throws(() => parseProof({ origin, reactive: null, callback: null, unavailable: ["Other RPC"] }, originHash));
});

test("malformed and mismatched proof responses are rejected", () => {
  assert.throws(() => parseProof({ origin, reactive: null, callback: null }, callbackHash));
  assert.throws(() => parseProof({ origin: { ...origin, maxSpend: "-1" }, reactive: null, callback: null }, originHash));
  assert.throws(() => parseProof({ origin, reactive: {}, callback: null }, originHash));
  assert.throws(() => parseProof({
    origin,
    reactive: null,
    callback: { hash: callbackHash, timestamp: 1700000020, outcome: 5, amountBought: "0", amountSpent: "0" },
  }, originHash));
});
