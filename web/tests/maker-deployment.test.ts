import assert from "node:assert/strict";
import test from "node:test";
import { getMakerDeployment } from "../lib/maker-deployment.ts";

const address = (byte: string) => `0x${byte.repeat(40)}`;
const deployment = {
  base: { desk: address("1"), startBlock: "120" },
  lasna: { reactor: address("2"), startBlock: "321" },
  unichain: { vault: address("3"), startBlock: "842" },
};

test("maker deployment requires all three addresses and decimal start blocks", () => {
  assert.deepEqual(getMakerDeployment(deployment), deployment);
  assert.equal(getMakerDeployment({}), null);
  assert.equal(getMakerDeployment({ ...deployment, unichain: {} }), null);
  assert.equal(getMakerDeployment({ ...deployment, base: { ...deployment.base, desk: address("0") } }), null);
  assert.equal(getMakerDeployment({ ...deployment, lasna: { ...deployment.lasna, startBlock: 321 } }), null);
  assert.equal(getMakerDeployment({ ...deployment, lasna: { ...deployment.lasna, startBlock: "0x12" } }), null);
});
