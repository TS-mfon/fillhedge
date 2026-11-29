import type { Address, Hash } from "viem";
import { ETH_DECIMALS, isChainAddress, readTransactionHash, type RunProof } from "../../lib/demo-model.ts";
import { makerFillAmounts, parseTokenAmount, type MakerQuote } from "../../lib/maker-rules.ts";

export function listingHref(maker: Address, hash: Hash | null = null): string {
  const path = "/marketplace/" + maker.toLowerCase();
  return hash ? path + "?tx=" + hash : path;
}

export function readListingLink(value: string, origin: string): string | null {
  const input = value.trim();
  if (isChainAddress(input)) return listingHref(input);
  if (!input.startsWith("/") && !/^https?:\/\//i.test(input)) return null;

  try {
    const url = new URL(input, origin);
    if (url.origin !== origin || url.username || url.password) return null;

    const pathname = url.pathname.replace(/\/$/, "");
    const makerValues = url.searchParams.getAll("maker");
    const maker = pathname === "/maker" && makerValues.length === 1
      ? makerValues[0]
      : /^\/marketplace\/([^/]+)$/.exec(pathname)?.[1];
    if (!isChainAddress(maker)) return null;

    const hashes = url.searchParams.getAll("tx");
    const hash = hashes.length === 1 ? readTransactionHash(hashes[0]) : null;
    return listingHref(maker, hash);
  } catch {
    return null;
  }
}

type Listing = { quote: MakerQuote; buyable: bigint };

export type PurchaseReview = { quote: MakerQuote; amount: bigint; payment: bigint };

export function reviewPurchase(value: string, listing: Listing): { review: PurchaseReview } | { error: string } {
  const amount = parseTokenAmount(value, ETH_DECIMALS);
  if (!amount) return { error: "Enter a DemoETH amount greater than zero using up to 18 decimal places." };
  const costs = makerFillAmounts(listing.quote, amount);
  if (!costs || amount > listing.buyable) return { error: "Enter an amount within the available inventory." };
  return { review: { quote: listing.quote, amount, payment: costs.proceeds } };
}

export function isReviewCurrent(review: PurchaseReview, listing: Listing): boolean {
  return review.quote.revision === listing.quote.revision
    && review.quote.askPrice === listing.quote.askPrice
    && review.amount <= listing.buyable;
}

export function getBuyerSale(proof: RunProof | null, maker: Address) {
  const sale = proof?.origin;
  if (sale?.kind !== "maker" || sale.maker.toLowerCase() !== maker.toLowerCase()) return null;
  return sale;
}
