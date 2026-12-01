import type { Metadata } from "next";
import { Landing } from "../landing/landing";

export const metadata: Metadata = {
  title: "FillHedge | Inventory buybacks",
  description: "Sell inventory on Base Sepolia and attempt to buy it back on Unichain within a spending limit.",
};

export default function InventoryArchive() {
  return <Landing />;
}
