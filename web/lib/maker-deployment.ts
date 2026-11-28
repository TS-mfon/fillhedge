import type { Address } from "viem";
import manifest from "../maker-deployments.json" with { type: "json" };
import { isChainAddress } from "./demo-model.ts";

export type MakerDeployment = {
  base: { desk: Address; startBlock: string };
  lasna: { reactor: Address; startBlock: string };
  unichain: { vault: Address; startBlock: string };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readChain(value: unknown, contract: string) {
  if (!isRecord(value)) return null;
  const address = value[contract];
  const { startBlock } = value;
  if (!isChainAddress(address) || typeof startBlock !== "string" || !/^[0-9]+$/.test(startBlock)) return null;
  return { address: address.toLowerCase() as Address, startBlock };
}

export function getMakerDeployment(value: unknown = manifest): MakerDeployment | null {
  if (!isRecord(value)) return null;
  const base = readChain(value.base, "desk");
  const lasna = readChain(value.lasna, "reactor");
  const unichain = readChain(value.unichain, "vault");
  if (!base || !lasna || !unichain) return null;

  return {
    base: { desk: base.address, startBlock: base.startBlock },
    lasna: { reactor: lasna.address, startBlock: lasna.startBlock },
    unichain: { vault: unichain.address, startBlock: unichain.startBlock },
  };
}
