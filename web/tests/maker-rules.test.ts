import assert from "node:assert/strict";
import test from "node:test";
import { makerFillAmounts, parseMakerDraft, parseTokenAmount } from "../lib/maker-rules.ts";

const draft = {
  inventory: "2", askPrice: "2050.000003", minimumFill: ".1",
  maxBuybackPrice: "2030.000003", windowSeconds: "10", hedgeEnabled: true,
};

test("maker rules preserve the exact token units and whole-second window", () => {
  assert.deepEqual(parseMakerDraft(draft), {
    value: {
      inventory: 2_000_000_000_000_000_000n, askPrice: 2_050_000_003n, minimumFill: 100_000_000_000_000_000n,
      maxBuybackPrice: 2_030_000_003n, windowSeconds: 10n, hedgeEnabled: true,
    },
  });
  assert.equal(parseTokenAmount("0.0000001", 6), null);
  assert.equal(parseTokenAmount("1e3", 6), null);
  assert.equal(parseTokenAmount("340282366920938463463374607431768211456", 0), null);
});

test("the form rejects invalid rules without normalizing an amount or truncating the window", () => {
  for (const change of [
    { inventory: "0" }, { askPrice: "-1" }, { minimumFill: "0" },
    { maxBuybackPrice: "0" }, { windowSeconds: "0" }, { windowSeconds: "3601" }, { windowSeconds: "10.5" },
  ]) {
    assert.ok("error" in parseMakerDraft({ ...draft, ...change }));
  }
  assert.ok("value" in parseMakerDraft({ ...draft, minimumFill: "3", hedgeEnabled: false }));
  assert.ok("error" in parseMakerDraft({ ...draft, hedgeEnabled: false, maxBuybackPrice: "" }));
});

test("the partial fill ticket rounds the taker cost up and the cap down", () => {
  const parsed = parseMakerDraft(draft);
  assert.ok("value" in parsed);
  const quote = { ...parsed.value, revision: 7n };
  const amount = 500_000_000_000_000_000n;
  assert.deepEqual(makerFillAmounts(quote, amount), { proceeds: 1_025_000_002n, cap: 1_015_000_001n, hedge: "requested" });
  assert.deepEqual(makerFillAmounts({ ...quote, hedgeEnabled: false }, amount), { proceeds: 1_025_000_002n, cap: 0n, hedge: "disabled" });
  assert.equal(makerFillAmounts(quote, 0n), null);
  assert.equal(makerFillAmounts(quote, quote.inventory + 1n), null);
  assert.deepEqual(makerFillAmounts({ ...quote, inventory: 1n }, 1n), { proceeds: 1n, cap: 0n, hedge: "belowMinimum" });
});
