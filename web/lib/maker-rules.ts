import { ETH_DECIMALS, USD_DECIMALS } from "./demo-model.ts";

export type MakerQuoteInput = {
  inventory: bigint;
  askPrice: bigint;
  minimumFill: bigint;
  maxBuybackPrice: bigint;
  windowSeconds: bigint;
  hedgeEnabled: boolean;
};

export type MakerQuote = MakerQuoteInput & { revision: bigint };

export type MakerDraft = {
  [Key in Exclude<keyof MakerQuoteInput, "hedgeEnabled">]: string;
} & { hedgeEnabled: boolean };

export const MAX_UINT128 = 2n ** 128n - 1n;
export const MAX_UINT256 = 2n ** 256n - 1n;
const ONE_DEMO_ETH = 10n ** BigInt(ETH_DECIMALS);

export function parseTokenAmount(value: string, decimals: number, max = MAX_UINT128): bigint | null {
  const input = value.trim();
  if (input.length > 100 || !/^(?:\d+|\d*\.\d+)$/.test(input)) return null;
  const [whole, fraction = ""] = input.split(".");
  if (fraction.length > decimals) return null;
  const raw = BigInt((whole || "0") + fraction.padEnd(decimals, "0"));
  return raw <= max ? raw : null;
}

export function parseMakerDraft(draft: MakerDraft): { value: MakerQuoteInput } | { error: string } {
  const inventory = parseTokenAmount(draft.inventory, ETH_DECIMALS);
  if (!inventory) return { error: "Enter a positive DemoETH inventory with up to 18 decimal places." };
  const askPrice = parseTokenAmount(draft.askPrice, USD_DECIMALS);
  if (!askPrice) return { error: "Enter a positive ask price with up to 6 decimal places." };
  const minimumFill = parseTokenAmount(draft.minimumFill, ETH_DECIMALS);
  if (!minimumFill) return { error: "Enter a positive minimum hedge size with up to 18 decimal places." };
  const maxBuybackPrice = parseTokenAmount(draft.maxBuybackPrice, USD_DECIMALS);
  if (!maxBuybackPrice) return { error: "Enter a positive maximum buyback price with up to 6 decimal places." };
  const windowSeconds = parseTokenAmount(draft.windowSeconds, 0, 3600n);
  if (!windowSeconds) return { error: "Enter a hedge window between 1 and 3,600 whole seconds." };
  return { value: { inventory, askPrice, minimumFill, maxBuybackPrice, windowSeconds, hedgeEnabled: draft.hedgeEnabled } };
}

export function makerFillAmounts(quote: MakerQuote, amount: bigint) {
  if (amount <= 0n || amount > quote.inventory) return null;
  const hedge = !quote.hedgeEnabled ? "disabled" : amount < quote.minimumFill ? "belowMinimum" : "requested";
  return {
    proceeds: (amount * quote.askPrice + ONE_DEMO_ETH - 1n) / ONE_DEMO_ETH,
    cap: hedge === "requested" ? amount * quote.maxBuybackPrice / ONE_DEMO_ETH : 0n,
    hedge,
  } as const;
}
