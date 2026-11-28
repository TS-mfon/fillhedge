import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./interior.css";
import "./desk.css";

export const metadata: Metadata = {
  title: "FillHedge | Cross-chain hedge desk",
  description: "Fill a quote on Base Sepolia and trace the Reactive hedge to Unichain Sepolia.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
