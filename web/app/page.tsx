import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Landing } from "./landing/landing";
import { getDeployment } from "../lib/demo-deployment";

export const metadata: Metadata = {
  title: "FillHedge | Replace the inventory you just sold",
  description: "Follow a Base quote and its Reactive relay to an exact-output Uniswap v3 buyback on Unichain.",
};

export default async function Home({ searchParams }: { searchParams: Promise<{ tx?: string | string[] }> }) {
  const { tx } = await searchParams;
  if (tx !== undefined) {
    const query = new URLSearchParams();
    for (const value of Array.isArray(tx) ? tx : [tx]) query.append("tx", value);
    redirect(`/app?${query}`);
  }

  return <Landing deployment={getDeployment()} />;
}
