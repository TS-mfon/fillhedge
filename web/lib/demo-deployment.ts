import type { Address } from "viem";
import manifest from "../deployments.json";
import { isChainAddress } from "./demo-model";

type TokenDeployment = { demoEth: Address; demoUsd: Address };

export type Deployment = {
  base: TokenDeployment & { desk: Address; startBlock: string };
  lasna: { reactor: Address; startBlock: string };
  unichain: TokenDeployment & { vault: Address; pool: Address; startBlock: string };
};

function hasRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hasStartBlock(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]+$/.test(value);
}

export function getDeployment(value: unknown = manifest): Deployment | null {
  if (!hasRecord(value)) return null;
  const { base, lasna, unichain } = value;
  if (!hasRecord(base) || !hasRecord(lasna) || !hasRecord(unichain)) return null;
  if (
    !isChainAddress(base.desk) || !isChainAddress(base.demoEth) || !isChainAddress(base.demoUsd) || !hasStartBlock(base.startBlock) ||
    !isChainAddress(lasna.reactor) || !hasStartBlock(lasna.startBlock) ||
    !isChainAddress(unichain.vault) || !isChainAddress(unichain.pool) || !isChainAddress(unichain.demoEth) ||
    !isChainAddress(unichain.demoUsd) || !hasStartBlock(unichain.startBlock)
  ) return null;

  return {
    base: { desk: base.desk, demoEth: base.demoEth, demoUsd: base.demoUsd, startBlock: base.startBlock },
    lasna: { reactor: lasna.reactor, startBlock: lasna.startBlock },
    unichain: {
      vault: unichain.vault, pool: unichain.pool, demoEth: unichain.demoEth, demoUsd: unichain.demoUsd, startBlock: unichain.startBlock,
    },
  };
}
