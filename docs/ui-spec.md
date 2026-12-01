# FillHedge interface brief

This brief describes the archived inventory buyback interface. The current home page and test flow are documented in [Wallet Refill](../README.md).

Build a public landing page plus the trading, architecture, and evidence routes. The product is a prefunded testnet quote desk. A taker buys DemoETH on Base Sepolia, Reactive Lasna requests the hedge, and the Unichain callback attempts the exact-size buyback with the maker's spending cap. Use the two visual references as separate treatments of this same workflow.

Every route provides links to the trading desk and evidence. Use the existing Next.js application, contracts, manifest, and receipt API. Load the motion layers progressively so the page text, controls, links, and transaction states are available as regular HTML.

## Landing page · Disc and jewel case

Use Bricolage Grotesque 400 for display and body and IBM Plex Mono 400 for controls and metadata. Set ink to `#0d0d0d`, chalk to `#f1f1ee`, stone to `#d8d5cd`, and neon to `#00ff1f`. Use square edges, 1 px rules, 3 px focus outlines, and a 2 px fixed scroll progress indicator. The light section adapts to system dark mode. Keep the specification section neon.

### Hero

- Set the wordmark **FillHedge** flush left. Use the oversized tight display treatment from the reference. The product line is **Replace the inventory you just sold.**
- Keep the hero in document flow at 260svh on desktop. Link the top strip to the workflow, Architecture, and Evidence. The green dock at the end opens `/app` with the label **Open trading desk**.
- Use a transparent fixed Three.js canvas with pointer events disabled and a single jewel case. Use a silver label face with a translucent hub, reflective data side, and a green rim on the fifth disc. Apply the four reference artworks in mesh, ribbon, pinwheel, mesh, pinwheel order on the discs. Use the pinwheel on the booklet cover and the index artwork inside the lid.
- Scatter five discs low across the hero and scale them toward the right edge. Raise the open case over progress 0–0.30. Fly the discs to the hub in sequence, ending at 0.51, 0.565, 0.625, 0.685, and 0.745. Close the lid at 0.755–0.835. Ease and scale the case into the measured CTA anchor at 0.82–1.

### Workflow

- Reveal the explanation word by word on chalk. **A Base trade sells one DemoETH. Reactive Omni asks Unichain to buy the same amount back within your cap.** Use the five-column **Quote, Sale, Relay, Buyback, Receipt** row and land the mini discs in their corresponding cells. These are five steps from the user’s perspective. The evidence trail has three networks.
- Use the fixed preset values for the facts. The desk sells **1 DemoETH**. The standard cap is **2,030 DemoUSD**. The callback expires **10 s** after the sale timestamp. Use report data for measured latency when it exists.

### Integration notes

- Pin the dark technical panel within a 240vh range at desktop sizes. Use tabs such as **Trigger**, **Callback**, and **Evidence**, with copyable text. Tell the reader which contract emits the event, how Omni authenticates the two hops, and how to match a receipt to its Base transaction.
- Bring the closed case into view at 0–0.20, rotate it at 0.18–0.60, reveal the booklet at 0.60–0.73, then eject the discs over 0.70–1. Keep the UI above or outside the moving case.
- Draw the ragged monospace background from real product copy and active notes. Seed the layout deterministically. On fine pointers, repel nearby characters and ease them back while they change to neon. Sleep the simulation off-screen and at rest.

### Specifications

- Pin the green terms section within a 450vh desktop range. Show the pair, quote terms, three chain IDs, and proof route. Use a giant **F** with crop marks on the opposite side.
- Curve the discs in from the lower left and feed them edge-first into the letter. Start the five windows at 0.01, 0.17, 0.33, 0.49, and 0.65, lasting up to 0.35 each. Measure the slot and the other landing targets from the DOM after layout changes.
- Let Lenis smooth wheel scrolling when supported. At widths below 760 px or with reduced motion, use the static disc scatter, stack the terms, show the HTML letter, and keep native scroll and all links. Show the same copy when the WebGL layer or a texture cannot load.

## Trading, architecture, evidence · Sand and terracotta

Use the LITHO palette with `#120f0b` background, `#0c0a07` header, `#f4ece2` cream, and `#b9a993` muted copy. Use Oswald for large display type and Montserrat for content and controls. Use outlined display words, ruled groups, and a restrained grain. On fine desktop pointers, allow a small difference-blend dot and local displacement in the illustration. Preserve the native cursor and focus indicators for transaction fields.

Use a fixed Three.js cloud behind the content. On the architecture route, morph between the supplied pavilion, ribbed dome, and Ionic column as metaphors for the **Base desk**, **Lasna reactor**, and **Unichain settlement**. Sample the reference silhouettes into 60,000 desktop points and 25,000 mobile points. Weight edges and rims to preserve the structures, burst the cloud between shapes, and keep the positions linked to the corresponding section. Use sand `#d9b892` and terracotta `#c47a52`, modular grain, and visible depth. Keep a CSS or geometry fallback when the images cannot load.

### Trading desk · `/app`

- Lead with the 1 DemoETH sale, available scenarios, and entry paths. Let the user choose **Standard buyback** or **Tight spending cap** and **Sponsored** or **Connect wallet**. Switch connected wallets to Base Sepolia, offer the desk's faucet and approval when needed, and explain each signature.
- On submission, show Base sale, Lasna request, and Unichain result in order. Render exact bought and spent amounts, reserve balance, open inventory exposure, and observed spread. Link all available receipts. Keep the current run addressable by its Base hash.
- Treat WebGL as ambient. Inputs, buttons, focus states, and outcome text remain visible throughout. Use a readiness state until the deployment manifest is populated.

### Architecture · `/architecture`

- Place the strongest scroll choreography here. Give each chain a readable section with its input, contract, asset movement, and event. Explain the Lasna system guard, destination proxy and sender guards, deduplication, deadline, and capped exact-output swap.
- Use large split-type entrance reveals and optional hover-slowed labels drawn from the real system. Keep contract and network links available throughout the effect.

### Evidence · `/evidence`

- Let visitors paste an origin hash and open its three receipts. Display recorded sample count, p50, p95, five-second completion, and timeout count when a completed benchmark is published.
- Show the actual competing swap and quote before and after it when the repricing run is published. Distinguish block timestamps from monotonic RPC observation in the data labels.
- Keep the empty, waiting, executed, expired, insufficient reserve, and swap rejection states readable at 320 px. Surface RPC interruptions and let the user retry. Keep overlays and particle animation outside interactive hit targets.

## Verification

Check that `/inventory`, `/app`, `/architecture`, and `/evidence` have no horizontal overflow from 320 px through 2560 px. Exercise keyboard navigation, native scrolling with reduced motion, unavailable assets, and a disabled WebGL context. Verify the landing CTA reaches the desk, direct receipt links load, and both testnet entry paths use the same deployed contracts. Use explorer receipts and published evidence for all live claims.
