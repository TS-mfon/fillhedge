# FillHedge inventory buyback archive

This guide covers the original inventory buyback product and its testnet evidence. The current Buildathon entry is [Wallet Refill](../README.md).

**Replace the inventory you just sold.** FillHedge lets a maker list DemoETH on Base Sepolia and decide which sales should trigger a buyback. Reactive Lasna watches qualifying fills and requests a capped buyback from a seeded Uniswap v3 pool on Unichain Sepolia. The maker can trace each fill from the sale to its outcome.

- **Track** · Reactive Omni Buildathon, Every Second Counts
- **Networks** · Base Sepolia 84532 → Reactive Lasna 5318007 → Unichain Sepolia 1301
- **Testnet app** · [Inventory overview](https://fillhedge.vercel.app/inventory) · [Maker Dashboard](https://fillhedge.vercel.app/maker) · [Marketplace](https://fillhedge.vercel.app/marketplace) · [Interactive demo](https://fillhedge.vercel.app/app) · [Activity](https://fillhedge.vercel.app/activity)
- **Deployment and addresses** · [Maker contracts and funding](../web/maker-deployments.json) · [Preset contracts and pool](../web/deployments.json)
- **Design** · [Product-specific landing and app brief](ui-spec.md)

The manifest contains the contracts, seed transactions, and pool address after deployment. An empty manifest puts the UI in preview mode. The deployment script publishes addresses after verifying pool liquidity, token reserves, and callback wiring.

| Network | Deployed contract |
| --- | --- |
| Base Sepolia | [Quote desk](https://sepolia.basescan.org/address/0xE75abEd00b16895ECD7ef8A4f52c2Eb24482cd12) |
| Reactive Lasna | [Hedge reactor](https://lasna.reactscan.net/address/0xDc78cc0d3037E7B808649B6a8e38eaa3BC93486a) |
| Unichain Sepolia | [Hedge vault](https://unichain-sepolia.blockscout.com/address/0x0aDbE6F42EE533209b7F208c1ECF310459691E46) · [Seeded Uniswap v3 pool](https://unichain-sepolia.blockscout.com/address/0xa80004f56fAEe5c123165be97578C44Fa692f318) |

## Live smoke runs

Three funded fills used the same contracts as the trading desk. The tight-cap callback recorded a refusal with zero hedge spend.

| Scenario | Base | Lasna | Unichain | Settlement | Base-to-Unichain block delta |
| --- | --- | --- | --- | --- | --- |
| Standard buyback 1 | [Sale](https://sepolia.basescan.org/tx/0x102584f6d53e5e5805f2805a93e5384fd8e88cd356690994f3ba7ad46feb64fb) | [Request](https://lasna.reactscan.net/tx/0x60bb682a4fb2b7d20bdd14e64b5acfe7f6c3ded553aebda4b314d11361edd2e6) | [Result](https://unichain-sepolia.blockscout.com/tx/0x4d778299733ad9856b5c8ec456b7e211d7efdf17764a789d4782a8f688c7a0a7) | 1 DemoETH bought, 2,006.218678 DemoUSD spent | 2 s |
| Standard buyback 2 | [Sale](https://sepolia.basescan.org/tx/0x82a2af0eab711fb3bffc2f3a60d1b5ec3dcbcd557911de83cc97e176c7fef0c2) | [Request](https://lasna.reactscan.net/tx/0x39ad0a53ec9743b0fcf9ae73aebf2c03db9a757a7709af1f54a3b6dacee091dd) | [Result](https://unichain-sepolia.blockscout.com/tx/0x23af3a2ef166307769aa775ac7d6c94ea1d78ded7d889631c431e89bba2e6f5f) | 1 DemoETH bought, 2,006.620002 DemoUSD spent | 3 s |
| Tight spending cap | [Sale](https://sepolia.basescan.org/tx/0xe5cd62adcb834e74d45417a735ed58e7bb25e3b36bb2abdd5a16a58250baaba2) | [Request](https://lasna.reactscan.net/tx/0x78ebef9bf52935a0dbfb9dd6ef1b0975cddc2079a0aa0fae80bf36d6bbb360b9) | [Result](https://unichain-sepolia.blockscout.com/tx/0xb02c3e48bc0359550657733f5261d97899e61315a3691455c7d23ef8a23283f7) | 0 DemoETH bought, 0 DemoUSD spent | 2 s |

The [raw three-run report](../evidence/smoke.json) retains cross-chain timestamps and RPC observation times. These are smoke tests. The block clocks have different granularity and can skew.

## Who needs it

A spot market maker selling from inventory becomes short that amount relative to their starting balance. If the maker keeps a stablecoin reserve on a second venue, they can buy back the sold quantity there. A price change between the sale and the buyback can erase the spread or put the trade outside a risk limit. FillHedge automates that second leg for a maker already operating across both networks.

The origin sale settles immediately. The buyback is a separate transaction. If the cap, deadline, or reserve blocks the second leg, the maker keeps the sale proceeds and the inventory exposure stays open. Tokens are held locally on each chain, and the callback carries the trade instructions. This build trades one synthetic pair, DemoETH and DemoUSD.

## List inventory and complete a purchase

1. Open **Maker Dashboard** and connect an Ethereum wallet. Use the Base funding card to claim **2 DemoETH** to sell. Use the Unichain reserve card to claim **5,000 DemoUSD** for buybacks. Each claim needs native testnet ETH on its own network and is available once per wallet while funds remain. [Base Sepolia gas guide](https://docs.base.org/get-started/get-funds)
2. Enter the amount to sell, asking price, minimum qualifying purchase, maximum buyback price per DemoETH, and time limit. Select **Review listing**, then confirm the approval and publication in your wallet. The maker can publish one listing at a time.
3. Share the listing link with the buyer. In **Marketplace**, the buyer can also open the listing by entering the maker’s address. The buyer reviews a quantity and total payment, claims Base DemoUSD if needed, then confirms the purchase. The buyer receives DemoETH on Base and can share their Base sale receipt.
4. Open the sale receipt in **Activity**. A 0.5 DemoETH purchase below a 1 DemoETH minimum settles without a buyback. With the minimum lowered to 0.5 DemoETH, a later purchase of the same size qualifies. Check the outcome and open **Show technical details** to verify the individual transactions.

The Maker Dashboard includes an optional same-wallet test under **Testing options**. This uses the same wallet for both sides of the Base transaction. An executed buyback still spends the maker’s Unichain reserve.

The live smoke test used separate maker and buyer wallets. The first fill settled below the threshold. After the edit, the second fill bought exactly 0.5 DemoETH for 1,003.862130 DemoUSD in three seconds by block timestamp. [Below-minimum proof](https://fillhedge.vercel.app/evidence?tx=0x58864f75e597da26c316fa8606106d672055d86654f2b1752d4112831fe7afe0) · [Edited-rule proof](https://fillhedge.vercel.app/evidence?tx=0x4017bae8cfde809a32cd9a3f0c9126167455e5465fc7295558e5367588035d3a) · [Raw report](../evidence/maker-smoke.json)

The maker can deposit or withdraw DemoUSD from their reserve. Keep enough reserved for a pending eligible fill's full cap through its deadline. Sale proceeds arrive on Base and the buyback goes to the same maker address on Unichain.

## Run the sponsored presets

1. Open the **Demo**, choose **Profitable Buyback**, and select **Try the example**. **We pay the gas** uses funded test accounts. **Use my wallet** lets you act as the buyer with Base Sepolia ETH and DemoUSD.
2. Follow the sale of 1 DemoETH for 2,050 DemoUSD and the separate buyback attempt. A completed buyback shows actual spending and spread before gas.
3. Choose **Slippage Protection** to try the same sale with a 1,950 DemoUSD cap. A refusal leaves the Base sale settled. The result shows the reserve spend and any inventory still missing.
4. Copy the receipt link or paste the Base transaction hash in **Activity**. Use **Show technical details** to verify the transactions in the network explorers.

| Term | Profitable Buyback | Slippage Protection |
| --- | --- | --- |
| Taker receives on Base | 1 DemoETH | 1 DemoETH |
| Maker receives on Base | 2,050 DemoUSD | 2,050 DemoUSD |
| Target buyback on Unichain | 1 DemoETH | 1 DemoETH |
| Maximum hedge spend | 2,030 DemoUSD | 1,950 DemoUSD |
| Hedge deadline | Origin block timestamp + 10 s | Origin block timestamp + 10 s |

The Unichain fixture uses the official Uniswap v3 factory, position manager, and SwapRouter02. The deployer seeds a full-range, 0.30% pool starting near 2,000 DemoUSD per DemoETH and verifies the exact-output quote. The app shows observed amounts from events. The advertised scenario amounts are the terms encoded by the desk.

## Architecture and integration

```mermaid
sequenceDiagram
    actor Taker
    participant Desk as QuoteDesk · Base Sepolia
    participant Omni as Native Omni system · Lasna
    participant Reactor as HedgeReactor · Lasna
    participant Proxy as Callback proxy · Unichain Sepolia
    participant Vault as HedgeVault · Unichain Sepolia
    participant Pool as Uniswap v3 pool · Unichain Sepolia
    Taker->>Desk: fillQuote(scenario)
    Desk-->>Taker: 1 DemoETH
    Note over Desk: Send 2,050 DemoUSD to maker
    Desk-->>Omni: QuoteFilled(fillId, buyer, scenario, terms)
    Omni->>Reactor: react(logRecord)
    Reactor->>Omni: requestCallbackV_1_0(destination, vault, gas, payload)
    Omni->>Proxy: Deliver request
    Proxy->>Vault: executeHedge(reactor, fillId, originTxHash, terms)
    Vault->>Pool: Router exactOutputSingle(amountOut, amountInMaximum)
    Pool-->>Vault: Swap executed or reverted
    Note over Vault: Buyback output goes to maker on execution
    Vault-->>Proxy: HedgeResult(fillId, originTxHash, outcome, amounts)
```

| Component | Main entry point | What it owns |
| --- | --- | --- |
| [QuoteDesk](../contracts/src/QuoteDesk.sol) | `fillQuote(uint8)`, `claimDemoUsd()` | Taker faucet, funded sale inventory, fixed demo scenarios, unique fill IDs, timestamp deadlines. |
| [HedgeReactor](../contracts/src/HedgeReactor.sol) | `react(LogRecord)` | Native subscription to the Base desk and event topic. Authenticates the system caller, deduplicates fills, decodes immutable sale terms, and requests the destination callback. |
| [HedgeVault](../contracts/src/HedgeVault.sol) | `executeHedge(...)` | Native proxy and requesting reactor authentication, reserve and expiry checks, capped router approval, exact-output buyback, one terminal outcome per fill. |
| [DemoToken](../contracts/src/DemoToken.sol) | ERC-20 and issuer mint | Synthetic 18-decimal DemoETH and 6-decimal DemoUSD contracts, deployed separately on each rollup. |
| [Operator scripts](../scripts/README.md) | Deploy, benchmark, reprice | Chain-ID and bytecode checks, initial funding and pool seeding, resumable transaction journal, observer and evidence export. |
| [Next.js app](../web/app) | Landing, trading, architecture, evidence | Preset selection, wallet transactions, sponsored origin submission, receipt lookup, benchmark presentation. |

### How Omni does the work

The Lasna contract subscribes through the native system at `0x8888888888888888888888888888888888888888`. `react()` checks the source chain ID, emitter, and event signature. It accepts one request per fill ID and sends the exact filled quantity, cap, expiry, and origin transaction hash to the Unichain callback proxy. The request uses Omni's `requestCallbackV_1_0` and a 500,000 gas limit.

The proxy injects the requesting reactor into the leading address argument. The vault requires both the configured proxy caller and the configured Lasna reactor. The vault checks `block.timestamp` against the origin's deadline, requires the funded reserve, then approves only the requested maximum input for SwapRouter02. The router calls the configured 0.30% pool for the exact output and reverts atomically on a cap breach. The vault clears the approval and records the outcome. The buyback is delivered directly to the maker address.

The web service can initiate a sponsored **Base fill** and read public receipts. Omni dispatches the **Unichain hedge**. Closing the browser after submitting a Base trade does not stop a delivered subscription or callback. Lasna lREACT and Unichain ETH pay for the respective execution legs. The maker's DemoUSD pays only for the swap. [Reactive contracts](https://dev.reactive.network/reactive-contracts) · [Callback contracts](https://dev.reactive.network/callback-contracts) · [Gas accounting](https://dev.reactive.network/economy) · [Uniswap v3 deployments](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-unichain-deployments)

### Wallet-owned rules and reserves

| Contract | Implementation |
| --- | --- |
| [MakerQuoteDesk](../contracts/src/MakerQuoteDesk.sol) | Stores the quote under the maker's wallet address. Each save creates a revision. A buyer submits the revision reviewed and the desired quantity. The desk transfers the assets, decrements the listed inventory, and emits `MakerQuoteFilled` with the maker, rule revision, decision, quantity, cap, and deadline recorded when the sale settles. |
| [MakerHedgeReactor](../contracts/src/MakerHedgeReactor.sol) | Subscribes to `MakerQuoteFilled` on the maker desk with indexed decision `1`. Below-minimum sales and disabled rules settle on Base with their corresponding decision. For an eligible fill, the reactor verifies the emitter and requests one callback with the maker and the recorded terms. |
| [MakerHedgeVault](../contracts/src/MakerHedgeVault.sol) | Authenticates the callback proxy and reactor. Checks the maker's reserve and the deadline, approves the router up to the cap, and attempts the exact-output swap. A completed swap debits the actual cost from that maker's reserve and sends them the purchased tokens. Each fill records one terminal result. |

The Base desk rounds the sale payment up to the nearest DemoUSD base unit and rounds the buyback cap down. A maker edit applies to later fills. Confirmed fills carry the terms from their own revision. The proof API reads both desk deployments and uses the corresponding reactor and vault addresses for each receipt. A below-minimum or disabled fill completes the proof with its Base receipt.

### Events, outcomes, and evidence

- Base **`QuoteFilled`** binds the buyer, fill ID, scenario, executed quantity, proceeds, spend cap, and deadline. The event follows the token transfers.
- Lasna **`HedgeRequested`** binds the fill ID and Base hash to the exact callback parameters.
- Unichain **`HedgeResult`** uses those same identifiers and records the bought and spent amounts. The destination receipt also exposes the pool swap and token transfers for a successful hedge.
- Outcome codes are **1 executed**, **2 expired**, **3 insufficient reserve**, and **4 swap rejected**. A result above zero is terminal. An upstream delivery failure can leave the vault without a terminal event, so inspect the proxy receipt when a run stalls.

The app verifies the emitting addresses against the manifest. It correlates the ledger events by both fill ID and origin hash and shows legs as their RPCs return them. The public UI never fills in missing hashes.

### Routes and API

| URL | What to use it for |
| --- | --- |
| `/inventory` | Inventory product overview, walkthrough, and launch links |
| `/app` | Try a sponsored or connected-wallet test sale and see the buyback outcome |
| `/app?tx=0x...` | Open a shareable run by its Base transaction hash |
| `/maker` | Claim inventory, fund a reserve, publish or edit a listing, and share it |
| `/marketplace` | Find a listing by maker address or link |
| `/marketplace/0x...` | Review and purchase from a maker’s current listing |
| `/maker?maker=0x...` | Redirect an existing shared listing link to its purchase page |
| `/activity` | Follow a known sale and any buyback with a receipt link or Base hash |
| `/architecture` | Learn the workflow and expand **For developers** to inspect the contracts |
| `/evidence` | Look up receipts and inspect benchmark and repricing data |
| `GET /api/demo` | Check if the hosted sponsor is configured |
| `POST /api/demo` | Submit a sponsored fill with JSON `{"scenario":0}` or `{"scenario":1}`. Returns the Base hash. |
| `GET /api/run?hash=0x...` | Read `origin`, `reactive`, and `callback` records with timestamps and raw token units. A leg is null while its receipt is unavailable. |

## Build and deploy

Use Node 22.18 or later and Foundry. From the repository root:

```sh
npm --prefix contracts ci
npm --prefix contracts run setup:omni
npm --prefix web ci
npm --prefix contracts run build
npm --prefix web run dev
```

### Operator setup

1. Copy [the environment template](../.env.example) to `.env.local`. Use a dedicated testnet deployer, a dedicated Base sponsor, and a separate benchmark buyer. The deployer owns the fixed maker address and seeds both venues. The benchmark buyer sends DemoUSD to the maker just like a judge.
2. Fund the deployer with Base Sepolia ETH, Unichain Sepolia ETH, and Lasna lREACT. Reserve enough gas for deployments and callbacks. The deploy script provisions the other two wallets when configured.
3. Run the preflight, then deploy. Reuse the same ignored journal if an RPC or process interruption leaves a transaction pending.

```sh
node scripts/deploy.mjs --check
node scripts/deploy.mjs
FILLHEDGE_BENCHMARK_N=3 FILLHEDGE_BENCHMARK_SCENARIOS=0,0,1 \
  FILLHEDGE_BENCHMARK_OUTPUT=evidence/smoke.json node scripts/benchmark.mjs
```

4. Confirm two executed buybacks and one cap refusal in the smoke output. Verify the maker and reserve balance changes with the recorded receipts. Use the official faucets and documented callback funding routes if a network reports insufficient funds.
5. Point the hosting project at `web/`. Deploy the generated manifest with the build. Supply only the sponsor key and the printed `FILLHEDGE_SPONSOR_MAX_NONCE` to the server environment. Keep the deployer and benchmark keys in the operator environment. The sponsored route checks that it is signing for Base Sepolia and enforces the sponsor's finite nonce budget.
6. Run both scenarios with a fresh browser through both entry paths. Verify that the pool, desk, vault, and every receipt link open on the expected explorers.

[Full operator runbook](../scripts/README.md) · [Reactive testnet funding](https://dev.reactive.network/reactive-mainnet#get-testnet-react)

For maker rules, run `node scripts/deploy-maker.mjs --check`, then `node scripts/deploy-maker.mjs`. It verifies the existing Uniswap pool, deploys the three maker contracts, and writes `web/maker-deployments.json` after funding and wiring them. Run `node scripts/smoke-maker.mjs` to verify an edit with two live fills.

## Measure what Omni buys

Use a second seeded deployment for the 30-trial benchmark and the competing-swap experiment. The benchmark measures the whole loop from the Base origin to the Unichain callback and records every attempt, with the Lasna request between them. It reports sample counts, p50, p95, timeouts, and the share observed within five seconds.

- **Block clocks** are read from the three receipts. Cross-chain rounding and clock skew can affect the measured deltas.
- **RPC observation** uses a single monotonic clock for all three independently polled legs. It includes the public RPC and polling delay that an observer experiences.
- **Price movement** uses an actual Uniswap v3 trade on the seeded benchmark pool. The early case buys back within cap. The later case uses the same output and cap after the competing swap pushes the quote above it. The experiment saves the quote snapshots, the swap receipt, and the absence or presence of intervening liquidity changes.

Publish the verified `evidence/benchmark.json` and `evidence/reprice.json` under `web/public/evidence/` when releasing the site. Keep raw files in the repository so judges can reproduce the numbers and compare the hashes. [Benchmark commands and settings](../scripts/README.md#measure-live-latency-and-repricing) · [Track rules](https://blog.reactive.network/reactive-omni-buildathon-thirty-days-to-find-out-what-one-second-buys/)

## Verify locally

```sh
npm --prefix contracts test
npm --prefix contracts run test:coverage
node scripts/test-uniswap.mjs
node --test scripts/operator.test.mjs
npm --prefix web test
npm --prefix web run typecheck
npm --prefix web run build
```

The unit suite covers quote pricing and balances, callback identity, origin filtering, expiry, repeats, reserve limits, and cap refusal. The Uniswap test verifies pinned upstream package artifacts, deploys them in the Foundry EVM, seeds a pool, and exercises two real swaps, including a competing trade that raises the price. Its callback caller is part of the local fixture. Live execution evidence uses the native Omni system and transaction receipts from all three testnets.

| Symptom | Check |
| --- | --- |
| UI shows preview mode | Build with a verified `web/deployments.json`. |
| Base transaction reverted | Check the selected chain, buyer's DemoUSD balance, allowance, and available desk inventory. |
| Sale confirmed, Lasna missing | Check the subscription emitter and topic, reactor funding and debt, and indexed request logs. |
| Lasna confirmed, destination missing | Check the configured proxy and target, Unichain native gas funding, the delivery receipt, and the requested gas limit. |
| Destination result is a decline | Read its outcome code, deadline, current pool quote, and reserve. The Base trade still settled. |
| Sponsored runs unavailable | Check the server-only sponsor key, nonce ceiling, ETH balance, DemoUSD allowance, and deployment manifest. Try the connected-wallet path. |

## Original Buildathon evidence checklist

| Criterion | Evidence to show |
| --- | --- |
| **Execution** | Funded contracts and pool, two different terminal outcomes, and linked Base → Lasna → Unichain receipts. |
| **Integration** | The authenticated Lasna request selects the destination and carries the actual fill terms. The callback executes the Uniswap leg. |
| **Usefulness** | Compare the maker's open inventory and spread before and after a price move. |
| **Craft** | Run either entry path from the public UI. Verify the result against explorers, tests, and this runbook. |

Record a video under three minutes. Show the sponsored buyback, a connected-wallet cap refusal, the three receipts, and the repricing evidence. Submit the public repository, deployed addresses and proof hashes with the video. [DoraHacks](https://dorahacks.io/hackathon/reactive-omni-buildathon/detail)
