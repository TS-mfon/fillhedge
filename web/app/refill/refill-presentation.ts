import { formatUnits, isHash, maxUint256, parseUnits, type Hash } from "viem";
import { REFILL_DECIMALS, type RefillResult, type RefillStatus } from "../../lib/refill-model.ts";

export type PaymentReference = { hash: Hash; logIndex?: number };

export function paymentReference(hash: unknown, index: unknown = undefined): PaymentReference | null {
  if (typeof hash !== "string" || !isHash(hash)) return null;
  if (index === undefined) return { hash };
  if (typeof index !== "string" || !/^\d{1,10}$/.test(index)) return null;
  const logIndex = Number(index);
  return Number.isSafeInteger(logIndex) ? { hash, logIndex } : null;
}

export function paymentQuery({ hash, logIndex }: PaymentReference, hashParam = "payment") {
  const query = new URLSearchParams({ [hashParam]: hash });
  if (logIndex !== undefined) query.set("log", String(logIndex));
  return query;
}

export function parseDemoUsd(value: string): bigint | null {
  if (!/^\d{1,78}(\.\d{1,6})?$/.test(value)) return null;
  const amount = parseUnits(value, REFILL_DECIMALS);
  return amount > 0n && amount <= maxUint256 ? amount : null;
}

export function formatDemoUsd(value: string | bigint, group = true) {
  const formatted = formatUnits(BigInt(value), REFILL_DECIMALS);
  if (!group) return formatted;
  const [whole, fraction] = formatted.split(".");
  const grouped = BigInt(whole).toLocaleString("en-US");
  return fraction ? `${grouped}.${fraction}` : grouped;
}

export function refillRuleState(rule: RefillStatus["rule"], registration: RefillStatus["registration"]) {
  if (rule.version === "0") return "unset";
  if (!rule.enabled) return "paused";
  return registration?.enabled && registration.version === rule.version && registration.fromBlock === rule.updatedAtBlock
    ? "active" : "activating";
}

export function resultCopy(result: RefillResult) {
  const after = formatDemoUsd(result.balanceAfter);
  const reserve = formatDemoUsd(result.reserveAfter);
  switch (result.outcome) {
    case 1:
      return {
        title: "Refilled",
        description: `We moved ${formatDemoUsd(result.amount)} DemoUSD from the reserve. The wallet went from ${formatDemoUsd(result.balanceBefore)} to ${after} DemoUSD.`,
        tone: "success",
      } as const;
    case 2:
      return {
        title: "Balance already sufficient",
        description: `The payment went through. The wallet still had ${after} DemoUSD at the check, so the reserve stayed at ${reserve} DemoUSD.`,
        tone: "neutral",
      } as const;
    case 3:
      return {
        title: "Reserve too low",
        description: `The payment went through. There wasn’t enough to refill the wallet in full, so the reserve stayed at ${reserve} DemoUSD.`,
        tone: "warning",
      } as const;
    case 4:
      return {
        title: "Rule changed or paused",
        description: `The payment went through. The rule changed before the refill, so the reserve stayed at ${reserve} DemoUSD.`,
        tone: "warning",
      } as const;
  }
}
