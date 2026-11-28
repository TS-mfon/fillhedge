import assert from "node:assert/strict";
import test from "node:test";
import { decodeFunctionData, encodeFunctionResult, erc20Abi, parseAbi, type EIP1193Provider, type Hash } from "viem";
import { buyMakerQuote, changeMakerReserve, publishMakerQuote } from "../lib/maker-wallet.ts";

const account = `0x${"11".repeat(20)}` as const;
const maker = `0x${"22".repeat(20)}` as const;
const desk = `0x${"33".repeat(20)}` as const;
const vault = `0x${"44".repeat(20)}` as const;
const token = `0x${"55".repeat(20)}` as const;
const quote = { inventory: 2n * 10n ** 18n, askPrice: 2_050_000_003n, minimumFill: 5n * 10n ** 17n,
  maxBuybackPrice: 2_030_000_003n, windowSeconds: 10n, hedgeEnabled: true };
const approvalHash = `0x${"66".repeat(32)}` as const;
const transactionHash = `0x${"77".repeat(32)}` as const;
const abi = parseAbi([
  "function quotes(address) view returns (uint128,uint128,uint128,uint128,uint64,uint64,bool)",
  "function saveQuote(uint128,uint128,uint128,uint128,uint64,bool) returns (uint64)",
  "function fillQuote(address,uint64,uint128) returns (bytes32)",
  "function deposit(uint256)",
  "function withdraw(uint256)",
]);

test("a fill during editing requires the maker to review the new inventory before publishing", async ({ mock }) => {
  const calls: Call[] = [];
  const result = encodeFunctionResult({ abi, functionName: "quotes", result: [
    10n ** 18n, quote.askPrice, quote.minimumFill, quote.maxBuybackPrice, quote.windowSeconds, 7n, true,
  ] });
  const readLatest: typeof fetch = async (_url, init) => Response.json(JSON.parse(String(init?.body)).map(({ id }: { id: number }) => ({
    id, jsonrpc: "2.0", result,
  })));
  mock.method(globalThis, "fetch", readLatest);
  await assert.rejects(publishMakerQuote(wallet("0x14a34", calls), account, desk, token, quote, () => {}, { inventory: quote.inventory, revision: 7n }), /inventory has changed/);
  assert.deepEqual(calls, []);
});

type Call = { to: string; data: Hash };

function wallet(chain: "0x14a34" | "0x515", calls: Call[]): EIP1193Provider {
  return {
    request: (async ({ method, params }: { method: string; params?: unknown[] }) => {
      if (method === "eth_accounts") return [account];
      if (method === "eth_chainId") return chain;
      assert.equal(method, "eth_sendTransaction");
      const call = params?.[0] as Call;
      calls.push(call);
      return call.to === token ? approvalHash : transactionHash;
    }) as EIP1193Provider["request"],
    on() {}, removeListener() {},
  };
}

function rpcMock(receipts: string[], allowance = 0n): typeof fetch {
  return async (_url, init) => {
    const requests = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] }[];
    return Response.json(requests.map(({ id, method, params }) => {
      if (method === "eth_call") return { id, jsonrpc: "2.0", result: `0x${allowance.toString(16).padStart(64, "0")}` };
      if (method === "eth_blockNumber") return { id, jsonrpc: "2.0", result: "0x1" };
      assert.equal(method, "eth_getTransactionReceipt");
      const hash = String(params[0]);
      receipts.push(hash);
      return { id, jsonrpc: "2.0", result: { transactionHash: hash, blockNumber: "0x1", logs: [], status: "0x1" } };
    }));
  };
}

test("publishing waits for the exact DemoETH approval before sending the maker's rules", async ({ mock }) => {
  const calls: Call[] = [];
  const receipts: string[] = [];
  mock.method(globalThis, "fetch", rpcMock(receipts));
  const hash = await publishMakerQuote(wallet("0x14a34", calls), account, desk, token, quote, () => {});
  assert.equal(hash, transactionHash);
  assert.deepEqual(receipts, [approvalHash, transactionHash]);
  assert.equal(calls[0].to, token);
  assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: calls[0].data }).args, [desk, quote.inventory]);
  assert.equal(calls[1].to, desk);
  assert.deepEqual(decodeFunctionData({ abi, data: calls[1].data }).args,
    [quote.inventory, quote.askPrice, quote.minimumFill, quote.maxBuybackPrice, quote.windowSeconds, true]);
});

test("buying uses the viewed maker, exact rounded allowance, revision and partial fill size", async ({ mock }) => {
  const calls: Call[] = [];
  const receipts: string[] = [];
  mock.method(globalThis, "fetch", rpcMock(receipts));
  const amount = 500_000_000_000_000_000n;
  const hash = await buyMakerQuote(wallet("0x14a34", calls), account, desk, token, maker, { ...quote, revision: 7n }, amount, () => {});
  assert.equal(hash, transactionHash);
  assert.deepEqual(receipts, [approvalHash]);
  assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: calls[0].data }).args, [desk, 1_025_000_002n]);
  assert.deepEqual(decodeFunctionData({ abi, data: calls[1].data }).args, [maker, 7n, amount]);
});

test("reserve deposits use Unichain and approval, while withdrawals use existing reserve", async ({ mock }) => {
  const calls: Call[] = [];
  const receipts: string[] = [];
  mock.method(globalThis, "fetch", rpcMock(receipts));
  const provider = wallet("0x515", calls);
  await changeMakerReserve(provider, account, vault, token, "deposit", 5_000_000n, () => {});
  await changeMakerReserve(provider, account, vault, token, "withdraw", 2_000_000n, () => {});
  assert.equal(calls.length, 3);
  assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: calls[0].data }).args, [vault, 5_000_000n]);
  assert.deepEqual(decodeFunctionData({ abi, data: calls[1].data }), { functionName: "deposit", args: [5_000_000n] });
  assert.deepEqual(decodeFunctionData({ abi, data: calls[2].data }), { functionName: "withdraw", args: [2_000_000n] });
  await assert.rejects(changeMakerReserve(wallet("0x14a34", []), account, vault, token, "withdraw", 1n, () => {}), /Unichain Sepolia/);
});
