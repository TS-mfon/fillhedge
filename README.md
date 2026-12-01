# FillHedge · Wallet Refill

**Keep your spending wallet topped up from money you’ve set aside.** Choose a minimum balance and a refill target. After you send DemoUSD, FillHedge checks the wallet and adds just enough from your reserve to reach the target if you’re below the minimum.

**Reactive Omni Buildathon · Set It and Forget It**

[Open Wallet Refill](https://fillhedge.vercel.app/) · [Watch the 40-second receipt walkthrough](https://fillhedge.vercel.app/evidence/wallet-refill-demo.webm) · [On-chain evidence](#verify-the-live-transactions) · [Deployment manifest](web/refill-deployments.json)

## Try it without a wallet

1. Select **Try an 80 DemoUSD payment**. FillHedge covers the testnet fee and sends a real payment from a funded example wallet. [Open the demo](https://fillhedge.vercel.app/)
2. Follow **What happened**. The payment takes the wallet from **100 to 20 DemoUSD**. Its minimum is **25 DemoUSD**, so the refill returns **80 DemoUSD** from its reserve and restores the balance to **100 DemoUSD**.
3. Open **Show technical details** to verify the payment, the Lasna request, and the Base refill. If the live sponsor is unavailable, open a recorded payment. [Verified example](https://fillhedge.vercel.app/?payment=0xbdda8617d893190e6eafea00a7dc9342dc2d53fdac3fbb8efdfd815d0cc92869&log=6)

The example has a finite allowance for test payments. Each run spends 80 DemoUSD from the example reserve.

## Set up your own wallet

1. Choose **Use my wallet**, connect an Ethereum wallet, and switch to Base Sepolia. Get Base Sepolia ETH for wallet fees if your balance is empty. [Open wallet mode](https://fillhedge.vercel.app/?mode=wallet#refill-desk) · [Base testnet faucets](https://docs.base.org/base-chain/tools/network-faucets)
2. Select **Claim 250 DemoUSD**. Each wallet can claim once while the test faucet has funds.
3. Under **Fund your reserve**, enter **150** and select **Add to reserve**. Confirm the token approval if your wallet asks for it, then confirm the deposit. This leaves **100 DemoUSD** in a newly funded spending wallet.
4. Set the **Minimum** to **25** and **Refill target** to **100**. Select **Save and enable rule**, confirm it, and wait for **Active**. These are example amounts. You can save your own limits.
5. Send **80 DemoUSD** to another test wallet with **Make a payment**. Payments made elsewhere with the same DemoUSD token also trigger the rule once it is active. To look up one of those payments, open **Check a past payment** and paste its Base Sepolia transaction hash.

You can edit or pause the rule and withdraw any remaining reserve from the same page. A payment at or above the minimum spends zero from the reserve. If a payment leaves the wallet below the minimum and the reserve cannot cover a full refill, the payment stays settled and the reserve stays intact.

## How the networks work together

```mermaid
sequenceDiagram
    actor Wallet as Spending wallet
    participant Token as DemoUSD · Base Sepolia
    participant Vault as Reserve vault · Base Sepolia
    participant Omni as Reactive Omni system · Lasna
    participant Reactor as Refill reactor · Lasna
    participant Proxy as Callback proxy · Base Sepolia
    Wallet->>Vault: Deposit funds and configure a rule
    Vault-->>Omni: RuleConfigured(wallet, version, enabled)
    Omni->>Reactor: Deliver the rule event
    Reactor->>Omni: Subscribe to Transfer events from that wallet
    Reactor-->>Omni: RuleRegistered
    Wallet->>Token: transfer(recipient, amount)
    Token-->>Omni: Transfer(wallet, recipient, amount)
    Omni->>Reactor: Deliver the payment event
    Reactor->>Omni: Request a Base callback for the payment and version
    Reactor-->>Omni: RefillRequested
    Omni->>Proxy: Deliver the callback
    Proxy->>Vault: executeRefill with authenticated reactor identity
    Vault->>Token: Read the wallet's current balance
    opt Below minimum and full refill is funded
        Vault->>Token: Transfer target minus current balance to wallet
    end
    Vault-->>Proxy: RefillResult with observed amounts
```

| Component | Responsibility |
| --- | --- |
| Reserve vault · Base Sepolia | Stores one rule and an isolated reserve for each wallet. It takes deposits, returns withdrawals, and handles the separately funded test faucet. The minimum must be positive and the target must be at least that minimum. [WalletRefillVault.sol](contracts/src/WalletRefillVault.sol) |
| Refill reactor · Reactive Lasna | Accepts logs from the native Omni system. It checks the chain ID, emitter, and event signature, then subscribes to the configured wallet’s indexed sender topic. It filters out self-transfers, zero-value transfers, burns, and transfers to the reserve vault. [WalletRefillReactor.sol](contracts/src/WalletRefillReactor.sol) |
| Callback proxy · Base Sepolia | Delivers the native request to `executeRefill`. The vault requires both the trusted proxy caller and the configured reactor address injected into the payload. [Reactive callback contracts](https://dev.reactive.network/callback-contracts) |
| Next.js app | Sends the preset Base payment or lets a user sign their own. It reads the status and receipts from the two networks. The automation runs through Omni once the payment is on-chain. [App](web/app/refill) · [Receipt reader](web/lib/server/refill-proof.ts) |

ERC-20 transfer logs report the amount sent. The vault checks the current wallet balance when the callback executes. Two quick payments can therefore produce two checks, each against the balance at that time. A refill takes exactly `target − balance` from that wallet’s reserve. Each network deduplicates a payment by its origin transaction hash and log index.

Saving or pausing a rule increments its version. The app shows **Active** after the matching version and activation block are observed on Lasna. Payments in the rule update block are excluded. A delayed callback carrying an old version records **Rule changed or paused** and spends zero.

DemoUSD stays on Base Sepolia. Lasna sends the callback instruction. The example sponsor pays its Base payment fee, and an owner pays Base Sepolia ETH for their own wallet transactions. The operator funds Lasna execution in lREACT and Base callback execution in ETH independently of DemoUSD reserves. [Omni subscriptions](https://dev.reactive.network/reactive-contracts) · [Native execution fees](https://dev.reactive.network/economy)

## Verify the live transactions

All four rows are ordinary ERC-20 payments followed by a native Lasna request and Base callback. The successful runs include a vault-to-wallet token transfer. The two zero-spend callbacks left the respective reserves at **160** and **60 DemoUSD**. [Raw receipts and amounts](web/public/evidence/refill-smoke.json)

| Run | Base payment | Lasna request | Base callback | Outcome |
| --- | --- | --- | --- | --- |
| Funded example | [Payment](https://sepolia.basescan.org/tx/0xbdda8617d893190e6eafea00a7dc9342dc2d53fdac3fbb8efdfd815d0cc92869) | [Request](https://lasna.reactscan.net/tx/0x116acd8aa38c7f356e53533790ef9b73022640ab87771455ae9a1d85d2bde60f) | [Result](https://sepolia.basescan.org/tx/0x0c1ed82a41778d0e3f84792926e07981336fb9398e3fa924dc40a7cd77683e09) | 80 DemoUSD refilled, 20 → 100 |
| Custom rule at minimum | [Payment](https://sepolia.basescan.org/tx/0xb8d197cb730df3663ad3f0aff7b36ee08955f3351024b4b27a41f029813eae71) | [Request](https://lasna.reactscan.net/tx/0x049944252f7fcf8d3ae5dc4d32d675cff5ae371e79a48cd9a9eebfc9e8fddac5) | [Result](https://sepolia.basescan.org/tx/0xfeec40abd471af8eab8d5d1113f803ef68b31312e017d2e52df3dbf38445cabf) | Balance stayed at 50 DemoUSD, zero spent |
| Custom rule below minimum | [Payment](https://sepolia.basescan.org/tx/0x3e1e77c040d86d1cf8e9ff51931bc3c63d0ffdb0a57a13dc9640d753addd0edb) | [Request](https://lasna.reactscan.net/tx/0xc4749fe7f454d51abf8f5bf037c6d8de713cb6426bab686ccbf93c2fbf2d2fd5) | [Result](https://sepolia.basescan.org/tx/0x7f810206d4bba53917c58efbfc2b5a2e7757406b3dcf23cb586fa190ee8d9ef4) | 100 DemoUSD refilled, 25 → 125 |
| Custom rule with too little reserve | [Payment](https://sepolia.basescan.org/tx/0xbbce96129a58d0461a722082762f4109e30f9c864ed32a7fafffe8a767bbc0c4) | [Request](https://lasna.reactscan.net/tx/0x8a1b86b7673635a98eb1177e5ec0c28306d7c2d8bf38127db31346ba4c7b89f8) | [Result](https://sepolia.basescan.org/tx/0x3fd64313d85c7aa7eafa20106be291fe291c804ebd25471ad1f0288312ad1394) | Balance stayed at 25 DemoUSD, zero spent |

| On-chain event | What to compare |
| --- | --- |
| Base `Transfer` | The DemoUSD emitter, wallet, recipient, amount, and log index. |
| Lasna `RefillRequested` | The origin hash, log index, source block, wallet, and rule version. |
| Base `RefillResult` | The same origin hash, log index, wallet and version, plus the amount moved and the balance and reserve readings. Outcome `1` means refilled, `2` means balance sufficient, `3` means reserve too low, and `4` means the rule changed or paused. |

**Awaiting result** means no callback result is available yet. The page shows payment confirmation and refill completion separately. Cross-chain block timestamps can skew and are included for inspection.

### Deployed addresses

| Network | Contracts |
| --- | --- |
| Base Sepolia · `84532` | [Reserve vault](https://sepolia.basescan.org/address/0x9c21eF0852A7568F667857eD1937b1dca1688924) · [DemoUSD token](https://sepolia.basescan.org/address/0xB02eE68e815E839c7e2f24078cD030985EBD45d7) · [Native callback proxy](https://sepolia.basescan.org/address/0x476F44b11F5C942c58f4c8E3d0300E5710743585) |
| Reactive Lasna · `5318007` | [Refill reactor](https://lasna.reactscan.net/address/0xE75abEd00b16895ECD7ef8A4f52c2Eb24482cd12) · [Native Omni system](https://lasna.reactscan.net/address/0x8888888888888888888888888888888888888888) |

The manifest records the addresses, deployment blocks, funding checks, and setup transaction hashes. [Wallet Refill deployment](web/refill-deployments.json)

### API

| Endpoint | Result |
| --- | --- |
| `GET /api/refill/demo` | Whether the sponsored example is ready. |
| `POST /api/refill/demo` | Submits the fixed 80 DemoUSD payment to the configured recipient with no request body. Returns the submitted Base transaction hash. |
| `GET /api/refill/status?wallet=0x...` | Wallet balance, reserve, faucet status, saved rule, and Lasna registration. |
| `GET /api/refill/run?hash=0x...&log=6` | Correlated payment, request, and result with Unix timestamps. Supply `log` for a transaction with multiple matching transfers. Pending legs can be `null`. DemoUSD amounts use six decimals and are encoded as base-unit strings. |

The sponsor checks its pending nonce, rule activation, live wallet and reserve balances, and gas funding before signing. The manifest sets an exclusive nonce ceiling. The only server-held signer funds the preset example.

## Build, test, and deploy

Use Node 22.18 or later and Foundry. Run these commands from the repository root.

```sh
npm --prefix contracts ci
npm --prefix contracts run setup:omni
npm --prefix web ci
npm --prefix contracts test
npm --prefix contracts run test:coverage
node --test scripts/*.test.mjs
npm --prefix web test
npm --prefix web run typecheck
npm --prefix web run build
npm --prefix web run dev
```

Deploy using the current DemoUSD issuer key, with Base Sepolia ETH and Lasna lREACT. The operator scripts generate separate example and smoke-test wallets, reuse the existing token, fund the reserve and callback providers, and wait for Lasna to register the example wallet.

```sh
npm --prefix contracts run build
node scripts/deploy-refill.mjs --prepare-wallets
node scripts/deploy-refill.mjs --check
node scripts/deploy-refill.mjs
node scripts/smoke-refill.mjs
```

Point the hosting project at `web/`. Set `FILLHEDGE_REFILL_SPONSOR_PRIVATE_KEY` as a server environment variable to enable sponsored payments. Keep the deployer and separate visitor keys in the operator environment. The smoke script verifies the sponsored path and the visitor’s own rule before release. [Environment template](.env.example) · [Operator runbook](scripts/README.md#deploy-wallet-refill)

## Inventory buyback archive

The earlier market-maker workflow, Uniswap integration, and testnet receipts are documented separately. [Open the inventory desk](https://fillhedge.vercel.app/inventory) · [Read the inventory guide](docs/inventory-buyback.md)
