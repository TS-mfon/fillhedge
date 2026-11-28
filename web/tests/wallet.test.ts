import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFunctionData, erc20Abi, parseAbi, toFunctionSelector, type EIP1193Provider } from "viem";
import { claimDemoUsd, fillFromWallet, readVaultReserve, readWalletBalances, switchToBase } from "../lib/wallet.ts";

const account = `0x${"11".repeat(20)}` as const;
const other = `0x${"22".repeat(20)}` as const;
const base = {
  desk: `0x${"33".repeat(20)}` as const,
  demoUsd: `0x${"44".repeat(20)}` as const,
  demoEth: `0x${"55".repeat(20)}` as const,
  startBlock: "1",
};
const approvalHash = `0x${"66".repeat(32)}` as const;
const fillHash = `0x${"77".repeat(32)}` as const;
const rpcMethods = { start: "eth_accounts", chain: "eth_chainId", send: "eth_sendTransaction" } as const;
type Request = { method: string; params?: unknown[] };

function provider(request: (input: Request) => Promise<unknown>): EIP1193Provider {
  return { request: request as EIP1193Provider["request"], on: () => {}, removeListener: () => {} };
}

test("wallet adds Base Sepolia if its switch request returns the unknown chain code", async () => {
  const methods: string[] = [];
  const wallet = provider(async ({ method, params }) => {
    methods.push(method);
    if (method === "wallet_switchEthereumChain") throw { code: 4902 };
    if (method === "wallet_addEthereumChain") assert.equal((params?.[0] as { chainId: string }).chainId, "0x14a34");
    if (method === rpcMethods.chain) return "0x14a34";
    return null;
  });

  await switchToBase(wallet);
  assert.deepEqual(methods, ["wallet_switchEthereumChain", "wallet_addEthereumChain", rpcMethods.chain]);
});

test("wallet proves approval before a fill and skips approval when allowance is already sufficient", async ({ mock }) => {
  const amount = 2_050_000_000n;
  let allowance = 0n;
  let submissionCount = 0;
  let approvalConfirmed = false;
  let approvalReverted = false;
  let walletAccount = account;
  const scenarios: number[] = [];
  const fillAbi = parseAbi(["function fillQuote(uint8 scenario) returns (bytes32)"]);

  mock.method(globalThis, "fetch", async (_url: URL | string | globalThis.Request, init?: RequestInit) => {
    const requests = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] }[];
    return Response.json(requests.map(({ id, method, params }) => {
      if (method === "eth_call") return { id, jsonrpc: "2.0", result: `0x${allowance.toString(16).padStart(64, "0")}` };
      if (method === "eth_blockNumber") return { id, jsonrpc: "2.0", result: "0x1" };
      assert.equal(method, "eth_getTransactionReceipt");
      assert.equal(params[0], approvalHash);
      approvalConfirmed = !approvalReverted;
      return { id, jsonrpc: "2.0", result: { transactionHash: approvalHash, blockNumber: "0x1", logs: [], status: approvalReverted ? "0x0" : "0x1" } };
    }));
  });

  const wallet = provider(async ({ method, params }) => {
    if (method === rpcMethods.start) return [walletAccount];
    if (method === rpcMethods.chain) return "0x14a34";
    assert.equal(method, rpcMethods.send);
    const transaction = params?.[0] as { to: string; data: `0x${string}` };
    submissionCount += 1;
    if (transaction.to === base.demoUsd) {
      assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: transaction.data }).args, [base.desk, amount]);
      return approvalHash;
    }
    assert.equal(transaction.to, base.desk);
    assert.equal(approvalConfirmed || allowance >= amount, true);
    const call = decodeFunctionData({ abi: fillAbi, data: transaction.data });
    assert.equal(call.functionName, "fillQuote");
    scenarios.push(call.args[0]);
    return fillHash;
  });

  const progress: string[] = [];
  assert.equal(await fillFromWallet(wallet, account, base, 0, (step) => progress.push(step)), fillHash);
  assert.equal(submissionCount, 2);
  assert.deepEqual(scenarios, [0]);
  assert.equal(progress.length, 3);

  allowance = amount;
  assert.equal(await fillFromWallet(wallet, account, base, 1, () => {}), fillHash);
  assert.equal(submissionCount, 3);
  assert.deepEqual(scenarios, [0, 1]);

  allowance = 0n;
  approvalReverted = true;
  await assert.rejects(fillFromWallet(wallet, account, base, 1, () => {}), /approval reverted/);
  assert.equal(submissionCount, 4);
  assert.deepEqual(scenarios, [0, 1]);

  walletAccount = other;
  await assert.rejects(fillFromWallet(wallet, account, base, 1, () => {}), /Select your connected account/);
  assert.equal(submissionCount, 4);
});

test("the wallet verifies a DemoUSD claim receipt and reads the owner’s balances and vault reserve", async ({ mock }) => {
  const unichain = { ...base, vault: other, pool: base.desk };
  const claimedSelector = toFunctionSelector("hasClaimedDemoUsd(address)");
  const balanceSelector = toFunctionSelector("balanceOf(address)");
  let submitted = false;
  mock.method(globalThis, "fetch", async (_url: URL | string | globalThis.Request, init?: RequestInit) => {
    const requests = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] }[];
    return Response.json(requests.map(({ id, method, params }) => {
      if (method === "eth_getTransactionReceipt") {
        assert(submitted);
        assert.equal(params[0], fillHash);
        return { id, jsonrpc: "2.0", result: { transactionHash: fillHash, blockNumber: "0x1", logs: [], status: "0x1" } };
      }
      if (method === "eth_blockNumber") return { id, jsonrpc: "2.0", result: "0x1" };
      if (method === "eth_getBalance") {
        assert.equal(params[0], account);
        return { id, jsonrpc: "2.0", result: "0x15" };
      }
      assert.equal(method, "eth_call");
      const { to, data } = params[0] as { to: string; data: string };
      if (data.startsWith(claimedSelector)) assert.equal(to, base.desk);
      else assert(data.startsWith(balanceSelector));
      const amount = to === base.desk ? 1n : to === base.demoEth ? 10n ** 18n : 5_000_000_000n;
      return { id, jsonrpc: "2.0", result: `0x${amount.toString(16).padStart(64, "0")}` };
    }));
  });

  const wallet = provider(async ({ method, params }) => {
    if (method === rpcMethods.start) return [account];
    if (method === rpcMethods.chain) return "0x14a34";
    assert.equal(method, rpcMethods.send);
    const transaction = params?.[0] as { to: string; data: string };
    assert.equal(transaction.to, base.desk);
    assert.equal(transaction.data, toFunctionSelector("claimDemoUsd()"));
    return fillHash;
  });

  await claimDemoUsd(wallet, account, base.desk, (hash) => {
    assert.equal(hash, fillHash);
    submitted = true;
  });
  assert.deepEqual(await readWalletBalances(account, base), { eth: 10n ** 18n, usd: 5_000_000_000n, claimed: true, gas: 21n });
  assert.deepEqual(await readVaultReserve(unichain), { usd: 5_000_000_000n });
});
