import type { Hash } from "viem";
import {
  displayUnits, ETH_DECIMALS, expectsHedge, explorers, isMakerSelfTest, readTransactionHash, USD_DECIMALS, type RunProof,
} from "./demo-model.ts";
import { receiptEconomics } from "./receipt-economics.ts";

export const demoScenarios = [
  { title: "Profitable Buyback", expectation: "Expected to buy back below the sale price at the demo pool’s starting price." },
  { title: "Slippage Protection", expectation: "Expected to skip the buyback when the price exceeds the lower cap." },
] as const;

export type ReceiptSharePage = "/app" | "/evidence" | "/activity";

export function saleConfirmationIssue(proof: RunProof | null, error: string | null) {
  if (proof?.origin || !error) return null;
  return error === "The Base transaction reverted." ? "Sale failed" : "Couldn’t confirm sale";
}

export function receiptSharePath(path: ReceiptSharePage, hash: Hash) {
  return `${path}?tx=${hash}`;
}

export function readReceiptReference(value: string, siteOrigin: string): Hash | null {
  const hash = readTransactionHash(value);
  if (hash) return hash;
  const input = value.trim();
  if (!input || input.length > 512) return null;
  try {
    const url = new URL(input, siteOrigin);
    const path = url.pathname.replace(/\/$/, "");
    if (url.username || url.password) return null;
    if (url.origin === explorers.base && path.startsWith("/tx/")) return readTransactionHash(path.slice(4));
    if (url.origin !== siteOrigin && url.origin !== "https://fillhedge.vercel.app") return null;
    if (!["/app", "/evidence", "/activity", "/maker"].includes(path) && !/^\/marketplace\/0x[0-9a-f]{40}$/i.test(path)) return null;
    const [transaction, extra] = url.searchParams.getAll("tx");
    return extra === undefined ? readTransactionHash(transaction) : null;
  } catch {
    return null;
  }
}

const rejection = {
  2: { status: "Buyback expired", title: "Buyback expired", explanation: "The instruction arrived after the maker’s deadline." },
  3: { status: "Reserve too low", title: "Buyback skipped", explanation: "The maker’s reserve could not cover the spending limit." },
  4: { status: "Swap refused", title: "Protected! Buyback skipped." },
} as const;

export function runResult(proof: RunProof | null, nowSeconds: number) {
  if (!proof?.origin) return null;
  const { origin, callback } = proof;
  const economics = receiptEconomics(proof);
  const selfTest = isMakerSelfTest(origin);
  const eligible = expectsHedge(origin);
  const received = `${displayUnits(origin.saleProceeds, USD_DECIMALS)} DemoUSD`;
  const spent = callback ? `${displayUnits(callback.amountSpent, USD_DECIMALS)} DemoUSD` : eligible ? "Pending" : "0 DemoUSD";
  const amounts = economics ? { sold: `${economics.sold} DemoETH`, received, spent } : null;
  const remaining = economics && economics.exposure !== "0" ? `${economics.exposure} DemoETH` : null;
  const spread = economics?.spread;
  const figures = { amounts, spread: null, remaining };

  if (!eligible) {
    return {
      ...figures, tone: "warning", status: "Buyback skipped", title: "Buyback skipped",
      explanation: origin.kind === "maker" && origin.decision === 0
        ? "The maker turned off automatic buybacks for this listing."
        : "The purchase was below the minimum size for a buyback.",
    } as const;
  }
  if (!callback) {
    const late = nowSeconds >= origin.deadline + 60;
    const status = late ? "Delivery unconfirmed" : "Buyback pending";
    return {
      ...figures, remaining: null, tone: late ? "warning" : "pending", status, title: status,
      explanation: late
        ? "The Base transaction is confirmed. The Unichain receipt is still missing."
        : "The Base transaction is confirmed. Waiting for the Unichain result.",
    } as const;
  }
  if (callback.outcome !== 1) {
    const rejected = rejection[callback.outcome];
    const cap = `${displayUnits(origin.maxSpend, USD_DECIMALS)} DemoUSD`;
    return {
      ...figures, tone: "warning", status: rejected.status, title: rejected.title,
      explanation: ("explanation" in rejected ? rejected.explanation : `The swap was refused with a ${cap} spending limit.`)
        + (selfTest ? "" : " The maker kept the sale payment."),
    } as const;
  }

  const bought = `${displayUnits(callback.amountBought, ETH_DECIMALS)} DemoETH`;
  const title = selfTest ? "Test buyback completed" : remaining ? "Buyback completed" : "Hedged! Inventory restored.";
  return {
    ...figures, tone: "success", status: "Buyback completed", title,
    explanation: `Uniswap bought back ${bought} on Unichain for ${spent}.`,
    spread: spread == null ? null : `${spread !== "0" && !spread.startsWith("−") ? "+" : ""}${spread} DemoUSD`,
  } as const;
}
