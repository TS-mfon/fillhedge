# FillHedge operator scripts

Run these commands from the repository root with Node 22.18 or later and Foundry. The scripts load the root `.env.local` and honor environment values set in the shell. Put `FILLHEDGE_PRIVATE_KEY` in that ignored file and use a dedicated testnet signer. `FILLHEDGE_SPONSOR_PRIVATE_KEY` enables sponsored web fills. `FILLHEDGE_BENCHMARK_PRIVATE_KEY` selects the benchmark and repricing buyer, separate from the deployer and sponsor.

```sh
npm --prefix web ci
npm --prefix contracts ci
npm --prefix contracts run setup:omni
npm --prefix contracts run build
node --test scripts/operator.test.mjs
```

## Deploy Wallet Refill

Use the issuer of the existing Base Sepolia DemoUSD token as the deployer. It needs Base Sepolia ETH and Lasna lREACT. The wallet generator writes separate sponsor and smoke-test keys to an ignored, owner-readable `.env.refill.local` file and prints their addresses.

```sh
npm --prefix contracts run build
node --test scripts/refill-operator.test.mjs
node scripts/deploy-refill.mjs --prepare-wallets
node scripts/deploy-refill.mjs --check
node scripts/deploy-refill.mjs
node scripts/smoke-refill.mjs
```

Deployment uses the native Base Sepolia callback proxy and the Lasna subscription service. It deploys and wires the vault and reactor, funds their native callback credit, funds the 250 DemoUSD claim, and sets up the sponsor's 25 DemoUSD minimum and 100 DemoUSD target. It publishes `web/refill-deployments.json` once Lasna acknowledges the sponsor's rule. Configure only `FILLHEDGE_REFILL_SPONSOR_PRIVATE_KEY` on the web host. The manifest's `demo.maxNonce` is an exclusive nonce ceiling derived from the mined setup transaction.

| Setting | Default |
| --- | --- |
| `FILLHEDGE_REFILL_SPONSOR_RUNS` | 30 payments, with 80 DemoUSD reserved for each |
| `FILLHEDGE_REFILL_SPONSOR_ETH` | 0.0005 Base Sepolia ETH |
| `FILLHEDGE_REFILL_VISITOR_ETH` | 0.00015 Base Sepolia ETH |
| `FILLHEDGE_REFILL_CALLBACK_ETH` | 0.001 Base Sepolia ETH |
| `FILLHEDGE_REFILL_REACTOR_LREACT` | 0.75 Lasna lREACT |
| `FILLHEDGE_REFILL_FAUCET_DEMO_USD` | 12,500 DemoUSD |
| `FILLHEDGE_REFILL_SMOKE_TIMEOUT_MS` | 180,000 ms per receipt or registration |

Run the smoke test before enabling the sponsor on the web host. It uses one sponsored payment, then claims funds and activates different settings for a separate wallet. Three ordinary payments from that wallet prove at-minimum zero spend, a successful refill, and insufficient-reserve zero spend. The script verifies settlement amounts and token transfers and writes the correlated receipts to `web/public/evidence/refill-smoke.json`. If a command is interrupted, rerun it with the same keys, build, and configuration. The ignored `.fillhedge-deployment-refill.json` and `.fillhedge-deployment-refill-smoke.json` journals record signed transactions before broadcast and resume from their receipts. [Reactive callback funding](https://dev.reactive.network/economy)

## Deploy and verify

```sh
node scripts/deploy.mjs --check
node scripts/deploy.mjs
```

The check reports deployer balances, configured native transfers, chain IDs, and gas prices. Fund the signers with ETH on Base Sepolia and Unichain Sepolia and lREACT on Reactive Lasna. Leave additional native currency for deployment gas. RPC overrides are `BASE_RPC_URL`, `LASNA_RPC_URL`, and `UNICHAIN_RPC_URL`, all HTTPS.

| Setting | Default |
| --- | --- |
| `FILLHEDGE_LASNA_REACTOR_NATIVE` | 0.75 lREACT |
| `FILLHEDGE_UNICHAIN_VAULT_NATIVE` | 0.0001 ETH |
| `FILLHEDGE_BASE_SPONSOR_ETH` | 0.0001 ETH when configured |
| `FILLHEDGE_BASE_BENCHMARK_ETH` | 0.0001 ETH when configured |
| `FILLHEDGE_SPONSOR_ATTEMPTS` | 30 sponsored fills |
| `FILLHEDGE_VAULT_DEMO_USD` | 100,000 DemoUSD |
| `FILLHEDGE_DESK_DEMO_ETH` | 250 DemoETH |
| `FILLHEDGE_DESK_DEMO_USD` | 1,000,000 DemoUSD |
| `FILLHEDGE_POOL_DEMO_ETH` | 10,000 DemoETH, paired with 20,000,000 DemoUSD |
| `FILLHEDGE_REPRICE_AMOUNT_IN` | 400,000 DemoUSD |

The deploy script seeds a full-range position via the official Unichain Sepolia Uniswap V3 position manager at the 0.30% fee tier. It verifies the pool, records its exact-output quote, funds both Reactive contracts, checks debt, and sets the Lasna callback to the vault. The final public `web/deployments.json` contains deployment block numbers, addresses, funding reads, and transaction hashes. When the sponsor is configured, set the reported `FILLHEDGE_SPONSOR_MAX_NONCE` in the web server environment alongside the sponsor key. It is an exclusive nonce ceiling. When the benchmark buyer is configured, deployment funds its Base gas and mints enough DemoUSD for 50 fills.

## Deploy the maker desk

```sh
npm --prefix contracts run build
node scripts/deploy-maker.mjs --check
node scripts/deploy-maker.mjs
FILLHEDGE_MAKER_SMOKE_OUTPUT=evidence/maker-smoke-local.json node scripts/smoke-maker.mjs
```

Use the issuer of the existing demo tokens as the deployer. The maker deployment validates and uses the same token pair and Uniswap pool. It publishes `web/maker-deployments.json` and can resume from the ignored `.fillhedge-deployment-maker.json` journal. The script defaults to 50 DemoETH for the Base faucet, 125,000 DemoUSD for the Unichain faucet, 0.75 lREACT for the reactor, and 0.0001 Unichain ETH for the callback vault.

The live smoke uses the existing benchmark buyer and an operator-owned maker wallet with Base and Unichain gas. Set `FILLHEDGE_MAKER_SMOKE_PRIVATE_KEY` to use a dedicated maker. The buyer needs 2,055 Base DemoUSD for the two sales. The script verifies the before-and-after rule decisions, the maker's reserve debit, and delivery of the exact buyback amount. Choose a fresh output path per run.

If a run stops, rerun the same command with the same signers, contract build, configuration, and journal. The ignored `.fillhedge-deployment.json` journal records pending and mined transactions before publishing the web manifest. It can resubmit identical signed bytes after an interrupted broadcast and retries a reverted step with a fresh transaction. Keep the journal private while any transaction is pending. If an interrupted process leaves `.fillhedge-deployment.json.lock`, check that its recorded PID has exited before removing the lock. A pinned pending transaction that repeatedly fails to confirm needs its nonce and fee checked on that chain before further action.

## Measure live latency and repricing

To keep the public demo pool available at its starting price, deploy a separate set of contracts for experiments. Fund the signer for both sets if running them on the same networks.

```sh
FILLHEDGE_SPONSOR_PRIVATE_KEY= \
FILLHEDGE_DEPLOY_STATE=.fillhedge-deployment-benchmark.json \
FILLHEDGE_DEPLOYMENTS_PATH=evidence/benchmark-deployment.json \
node scripts/deploy.mjs

export FILLHEDGE_BENCHMARK_DEPLOYMENTS=evidence/benchmark-deployment.json
node scripts/benchmark.mjs
node scripts/reprice.mjs
```

`benchmark.mjs` submits 30 serial standard fills by default. `FILLHEDGE_BENCHMARK_N` changes the sample count. `FILLHEDGE_BENCHMARK_SCENARIOS=0,1` alternates the standard 2,030 DemoUSD cap and the tight 1,950 DemoUSD cap. Set `FILLHEDGE_BENCHMARK_PRIVATE_KEY` before deployment to provision and use a buyer that pays the maker from its own Base wallet. The default timeout is 60 seconds per trial and the nominal interval between RPC polls is 750 ms. Override them with `FILLHEDGE_BENCHMARK_TIMEOUT_MS` and `FILLHEDGE_BENCHMARK_POLL_MS`.

`evidence/benchmark.json` has the Base, Lasna, and Unichain transaction hashes and event payloads for each correlated fill. Each observer independently records when its RPC first returns the targeted event or receipt. The same monotonic clock measures those observations in milliseconds and Unix block timestamps provide a second clock in seconds. The JSON retains negative clock differences, nearest-rank p50 and p95 for complete correlated traces, and five-second counts and percentages over all recorded trials. A timeout or RPC error retains any available legs and contributes to the outcome totals. Use `FILLHEDGE_BENCHMARK_OUTPUT` to choose a fresh output file for each run.

`reprice.mjs` submits the first standard fill and waits for its executed hedge. It then uses the Unichain deployer account for a real DemoUSD-for-DemoETH trade in the same V3 pool. It quotes 1 DemoETH again and submits an identical Base fill after the trade moves the quote over the cap. `evidence/reprice.json` includes both fill traces, the competing swap receipt and pool event, and the quotes before and after the move. A passing run has an executed first hedge and a swap rejection before the second fill's deadline, with the competing swap as the sole pool swap or liquidity change between the pre-swap quote and the rejection. Set `FILLHEDGE_REPRICE_OUTPUT` for a fresh record on each attempt.

The [Reactive economy documentation](https://dev.reactive.network/economy) describes native balances and debt settlement. The [Uniswap V3 Unichain deployment table](https://docs.uniswap.org/contracts/v3/reference/deployments/unichain-deployments) lists the factory, quoter, router, and position manager used here.
