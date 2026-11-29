export const artwork = {
  mesh: "/landing/mesh.webp",
  pinwheel: "/landing/pinwheel.webp",
  ribbon: "/landing/ribbon.webp",
  bookletInside: "/landing/index.webp",
};

export const stages = [
  { name: "Maker lists", chain: "Base Sepolia", art: "mesh", color: "#c9d4d0", text: "The maker sets a sale price, offers inventory, and chooses when to buy it back." },
  { name: "Buyer purchases", chain: "Base Sepolia", art: "ribbon", color: "#d3bd9c", text: "The buyer receives DemoETH. The maker receives the payment." },
  { name: "Reactive detects", chain: "Reactive Lasna", art: "pinwheel", color: "#a1a9d7", text: "Reactive sees that the sale met the maker’s rules and sends the buyback instruction." },
  { name: "Buyback attempted", chain: "Unichain Sepolia", art: "mesh", color: "#b8cc98", text: "FillHedge tries to replace the amount sold using the maker’s Unichain reserve." },
  { name: "Maker sees the result", chain: "Activity", art: "pinwheel", color: "#00ff1f", text: "The maker sees what was bought back, how much it cost, and any inventory still missing." },
] as const;
