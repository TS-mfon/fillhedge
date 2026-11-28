import { displayUnits, ETH_DECIMALS, expectsHedge, isMakerSelfTest, USD_DECIMALS, type RunProof } from "./demo-model.ts";

export function receiptEconomics(proof: RunProof | null) {
  if (!proof?.origin || isMakerSelfTest(proof.origin)) return null;
  const { origin, callback } = proof;
  const sold = BigInt(origin.amountOut);
  const bought = callback ? BigInt(callback.amountBought) : 0n;
  const spread = callback?.outcome === 1 ? BigInt(origin.saleProceeds) - BigInt(callback.amountSpent) : null;

  return {
    sold: displayUnits(sold, ETH_DECIMALS),
    bought: callback || !expectsHedge(origin) ? displayUnits(bought, ETH_DECIMALS) : null,
    exposure: displayUnits(sold > bought ? sold - bought : 0n, ETH_DECIMALS),
    spread: spread === null ? null : `${spread < 0n ? "−" : ""}${displayUnits(spread < 0n ? -spread : spread, USD_DECIMALS)}`,
  };
}
