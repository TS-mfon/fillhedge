import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Landing } from "./landing/landing";

export const metadata: Metadata = {
  title: "FillHedge | Automate your cross-chain inventory buybacks",
  description: "List inventory on Base. When it sells, FillHedge attempts to buy back the same amount on Unichain within your spending limit.",
};

export default async function Home({ searchParams }: { searchParams: Promise<{ tx?: string | string[] }> }) {
  const { tx } = await searchParams;
  if (tx !== undefined) {
    const query = new URLSearchParams();
    for (const value of Array.isArray(tx) ? tx : [tx]) query.append("tx", value);
    redirect(`/app?${query}`);
  }

  return <Landing />;
}
