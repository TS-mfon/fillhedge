import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./interior.css";
import "./desk.css";

export const metadata: Metadata = {
  title: "FillHedge | Automatic inventory buybacks",
  description: "List DemoETH on Base Sepolia and automatically attempt to buy it back on Unichain within your spending limit.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
