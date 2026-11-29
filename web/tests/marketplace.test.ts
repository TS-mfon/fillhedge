import assert from "node:assert/strict";
import test from "node:test";
import { getBuyerSale, isReviewCurrent, readListingLink, reviewPurchase } from "../app/marketplace/listing-model.ts";
import type { ProofOrigin } from "../lib/demo-model.ts";

const origin = "https://fillhedge.vercel.app";
const maker = "0x743754e394495a748e4cd408ceda33b390b31823";
const buyer = "0x8347bcaaa74cd523affd1494fc8604708d1a7452";
const tx = `0x${"c".repeat(64)}` as const;
const quote = {
  inventory: 10n ** 18n,
  askPrice: 2_050_000_003n,
  minimumFill: 10n ** 18n,
  maxBuybackPrice: 2_030_000_000n,
  windowSeconds: 30n,
  revision: 7n,
  hedgeEnabled: true,
};
const listing = { quote, buyable: 800_000_000_000_000_000n };

test("listing lookup accepts addresses and same-site buyer links", () => {
  assert.equal(readListingLink(`  ${maker}  `, origin), `/marketplace/${maker}`);
  assert.equal(readListingLink(`${origin}/maker?maker=${maker}&tx=${tx}`, origin), `/marketplace/${maker}?tx=${tx}`);
  assert.equal(readListingLink(`/marketplace/${maker}/`, origin), `/marketplace/${maker}`);
});

test("listing lookup rejects external links and invalid maker addresses", () => {
  assert.equal(readListingLink(`https://example.com/maker?maker=${maker}`, origin), null);
  assert.equal(readListingLink(`//example.com/marketplace/${maker}`, origin), null);
  assert.equal(readListingLink(`/maker?maker=${maker}&maker=${buyer}`, origin), null);
  assert.equal(readListingLink(`/address/${maker}`, origin), null);
  assert.equal(readListingLink(`0x${"0".repeat(40)}`, origin), null);
  assert.equal(readListingLink(`/marketplace/${maker}?tx=bad`, origin), `/marketplace/${maker}`);
});

test("review captures the quote revision and uses the contract's rounded buyer cost", () => {
  const result = reviewPurchase("0.5", listing);
  assert.ok("review" in result);
  assert.equal(result.review.quote.revision, 7n);
  assert.equal(result.review.amount, 500_000_000_000_000_000n);
  assert.equal(result.review.payment, 1_025_000_002n);
  assert.equal(isReviewCurrent(result.review, listing), true);
  assert.equal(isReviewCurrent(result.review, { ...listing, buyable: result.review.amount - 1n }), false);
  assert.equal(isReviewCurrent(result.review, { ...listing, quote: { ...quote, revision: 8n } }), false);
});

test("review validates quantity against actual purchasable inventory", () => {
  for (const quantity of ["", "-1", "0", "1e-6", "0.0000000000000000001", "0.9"]) {
    assert.ok("error" in reviewPurchase(quantity, listing));
  }
});

test("a receipt is scoped to the maker of the verified sale", () => {
  const receipt = { buyer, hash: tx, fillId: tx, timestamp: 100, deadline: 110, amountOut: "500000000000000000", saleProceeds: "1025000002", maxSpend: "1015000000" } as const;
  const sale: ProofOrigin = { ...receipt, kind: "maker", maker, decision: 2, revision: "7", minimumFill: "1000000000000000000" };
  assert.equal(getBuyerSale({ origin: sale, reactive: null, callback: null }, maker), sale);
  assert.equal(getBuyerSale({ origin: sale, reactive: null, callback: null }, buyer), null);
  assert.equal(getBuyerSale({ origin: { ...receipt, kind: "preset", scenario: 0 }, reactive: null, callback: null }, maker), null);
  assert.equal(getBuyerSale(null, maker), null);
});
