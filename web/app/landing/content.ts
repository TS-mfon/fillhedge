export const artwork = {
  mesh: "/landing/mesh.webp",
  pinwheel: "/landing/pinwheel.webp",
  ribbon: "/landing/ribbon.webp",
  bookletInside: "/landing/index.webp",
};

export const stages = [
  { name: "Quote", chain: "Base Sepolia", art: "mesh", color: "#c9d4d0", text: "Publish a quote with your minimum hedge size, buyback limit, and deadline." },
  { name: "Sale", chain: "Base Sepolia", art: "ribbon", color: "#d3bd9c", text: "The buyer pays 2,050 DemoUSD for 1 DemoETH." },
  { name: "Relay", chain: "Reactive Lasna", art: "pinwheel", color: "#a1a9d7", text: "Reactive forwards the fill ID and hedge terms." },
  { name: "Buyback", chain: "Unichain Sepolia", art: "mesh", color: "#b8cc98", text: "The vault requests exactly 1 DemoETH from Uniswap v3." },
  { name: "Receipt", chain: "Unichain Sepolia", art: "pinwheel", color: "#00ff1f", text: "Read the buyback amount, spend, or refusal on-chain." },
] as const;
