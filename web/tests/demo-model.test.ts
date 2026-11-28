import assert from "node:assert/strict";
import test from "node:test";
import { displayUnits, makerSkipReason, parseProof, proofProgress, proofStages, quoteScenarios, readTransactionHash } from "../lib/demo-model.ts";
import { receiptEconomics } from "../lib/receipt-economics.ts";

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
const { scenario: _scenario, ...sale } = origin;
const makerSale = {
  ...sale,
  kind: "maker",
  maker: `0x${"06".repeat(20)}`,
  decision: 1,
  revision: "9007199254740993",
  minimumFill: "500000000000000000",
};

test("a same-wallet maker fill has buyback receipts without sale economics", () => {
  const proof = parseProof({
    origin: { ...makerSale, maker: "0x" + "aB".repeat(20), buyer: "0x" + "Ab".repeat(20) },
    reactive: { hash: reactiveHash, timestamp: 1700000001 },
    callback: { hash: callbackHash, timestamp: 1700000002, outcome: 1, amountBought: origin.amountOut, amountSpent: "2000000000" },
  }, originHash);
  assert.equal(receiptEconomics(proof), null);
  assert.equal(proofProgress(proof).complete, true);
});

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

test("preset receipts retain their original shape and three-stage behavior", () => {
  const proof = parseProof({ origin, reactive: null, callback: null }, originHash);
  assert.deepEqual(proof.origin, origin);
  assert.deepEqual(proofProgress(proof), { confirmed: 1, expected: 3, complete: false });
});

test("disabled and below-minimum maker fills complete with their Base receipt and open exposure", () => {
  const reasons = {
    0: "Hedging was disabled when this sale filled.",
    2: "This sale was below the maker’s minimum hedge size.",
  };
  for (const decision of [0, 2] as const) {
    const origin = { ...makerSale, decision, maxSpend: "0", deadline: 0 };
    const proof = parseProof({ origin, reactive: null, callback: null }, originHash);
    assert.deepEqual(proof.origin, origin);
    assert.equal(makerSkipReason(proof.origin), reasons[decision]);
    assert.deepEqual(proofProgress(proof), { confirmed: 1, expected: 1, complete: true });
    assert.deepEqual(proofStages(proof, true), ["confirmed", "skipped", "skipped"]);
    assert.deepEqual(receiptEconomics(proof), { sold: "1", bought: "0", exposure: "1", spread: null });
  }
});

test("a qualifying maker fill awaits both downstream receipts and retains its full revision", () => {
  const reactive = { hash: reactiveHash, timestamp: 1700000010 };
  const callback = { hash: callbackHash, timestamp: 1700000020, outcome: 1, amountBought: makerSale.amountOut, amountSpent: "1890000000" };
  const pending = parseProof({ origin: makerSale, reactive, callback: null }, originHash);
  assert.deepEqual(pending.origin, makerSale);
  assert.equal(makerSkipReason(pending.origin), null);
  assert.deepEqual(proofProgress(pending), { confirmed: 2, expected: 3, complete: false });
  assert.deepEqual(proofStages(pending, true), ["confirmed", "confirmed", "awaiting"]);
  const completed = parseProof({ origin: makerSale, reactive, callback }, originHash);
  assert.deepEqual(proofProgress(completed), { confirmed: 3, expected: 3, complete: true });
});

test("maker proof decoding rejects unknown decisions and inconsistent downstream receipts", () => {
  const source = { origin: makerSale, reactive: null, callback: null };
  for (const invalid of [
    { decision: 3 }, { maker: originHash }, { revision: String(2n ** 64n) }, { minimumFill: String(2n ** 128n) },
  ]) {
    assert.throws(() => parseProof({ ...source, origin: { ...makerSale, ...invalid } }, originHash));
  }
  assert.throws(() => parseProof({ ...source, origin: { ...makerSale, decision: 2 }, reactive: { hash: reactiveHash, timestamp: 1700000010 } }, originHash));
});
