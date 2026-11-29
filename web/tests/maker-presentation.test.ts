import assert from "node:assert/strict";
import test from "node:test";
import { demoEthClaimState } from "../app/maker/maker-presentation.ts";
import { listingHref } from "../app/marketplace/listing-model.ts";

const faucet = { status: "ready", values: { claimed: false, amount: 2n * 10n ** 18n, faucet: 48n * 10n ** 18n } } as const;
const funded = { status: "ready", values: { gas: 10n ** 14n } } as const;
const ready = { connected: true, onBase: true, faucet, wallet: funded } as const;

test("DemoETH funding shows the needed wallet step before reading the listing", () => {
  assert.equal(demoEthClaimState({ ...ready, connected: false }), "connect");
  assert.equal(demoEthClaimState({ ...ready, onBase: false }), "switch");
  assert.equal(demoEthClaimState({ ...ready, wallet: { status: "ready", values: { gas: 0n } } }), "gas");
  assert.equal(demoEthClaimState(ready), "claim");
});

test("DemoETH funding explains pending reads, read failures, and claim limits", () => {
  assert.equal(demoEthClaimState({ ...ready, faucet: { status: "loading" } }), "loading");
  assert.equal(demoEthClaimState({ ...ready, faucet: { status: "error" } }), "retry");
  assert.equal(demoEthClaimState({ ...ready, wallet: { status: "error" } }), "retry");
  assert.equal(demoEthClaimState({ ...ready, faucet: { ...faucet, values: { ...faucet.values, claimed: true } } }), "claimed");
  assert.equal(demoEthClaimState({ ...ready, faucet: { ...faucet, values: { ...faucet.values, faucet: 1n } } }), "empty");
});

test("a maker's shared listing keeps its address and optional transaction proof", () => {
  const maker = "0xA8455cB43ab679d35DeE294Df549092424841Ef6";
  const hash = "0x3d212fb3efaa69a02934549f1e34ca7376420cbc01cd411407f4d42e497fe4dc";
  assert.equal(listingHref(maker), `/marketplace/${maker.toLowerCase()}`);
  assert.equal(listingHref(maker, hash), `/marketplace/${maker.toLowerCase()}?tx=${hash}`);
});
