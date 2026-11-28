import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics, parseAbiItem, type Address, type Hash } from "viem";
import { ProofError, readProof } from "../lib/server/proof.ts";

const address = (digit: string): Address => `0x${digit.repeat(40)}`;
const hash = (digit: string): Hash => `0x${digit.repeat(64)}`;
const logsAt = (seed: string) => ({
  base: { desk: address(seed), startBlock: "63" },
  lasna: { reactor: address(seed + "0").slice(0, 42) as Address, startBlock: "63" },
  unichain: { vault: address(seed + "1").slice(0, 42) as Address, startBlock: "63" },
});
const deployments = { preset: logsAt("a"), maker: logsAt("b") };
const presetEvent = parseAbiItem("event QuoteFilled(bytes32 indexed fillId, address indexed buyer, uint8 indexed scenario, uint256 amountOut, uint256 saleProceeds, uint256 maxSpend, uint64 deadline)");
const makerEvent = parseAbiItem("event MakerQuoteFilled(bytes32 indexed fillId, address indexed maker, uint8 indexed decision, address buyer, uint256 amountOut, uint256 saleProceeds, uint256 maxSpend, uint64 deadline, uint64 revision, uint128 minimumFill)");
const relayEvent = parseAbiItem("event HedgeRequested(bytes32 indexed fillId, bytes32 indexed originTxHash, uint256 amountOut, uint256 maxSpend, uint64 deadline)");
const resultEvent = parseAbiItem("event HedgeResult(bytes32 indexed fillId, bytes32 indexed originTxHash, uint8 outcome, uint256 amountBought, uint256 amountSpent)");
const fillId = hash("a");
const maker = address("1");
const buyer = address("2");
const amountOut = 10n ** 18n;
const maxSpend = 2_030_000_000n;
const proceeds = 2_050_000_000n;
const cutoff = 1010n;

function entry(emitter: Address, transactionHash: Hash, topics: readonly (Hash | null | Hash[])[], data: Hash) {
  return { address: emitter, topics, data, transactionHash, blockHash: hash("e"), blockNumber: "0x40", logIndex: "0x0", transactionIndex: "0x0", removed: false };
}

function originLog(transaction: Hash, decision: 0 | 1 | 2, emitter = deployments.maker.base.desk) {
  return entry(emitter, transaction,
    encodeEventTopics({ abi: [makerEvent], args: { fillId, maker, decision } }),
    encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint64" }, { type: "uint64" }, { type: "uint128" }],
      [buyer, amountOut, proceeds, decision === 1 ? maxSpend : 0n, decision === 1 ? cutoff : 0n, 16n, 500_000_000_000_000_000n]),
  );
}

type MockRpc = { id: number; method: string; params: unknown[] };
const block = { number: "0x40", timestamp: "0x3e8", hash: hash("e"), transactions: [] };

function respond(log: ReturnType<typeof entry>, handleLogs?: (params: unknown[]) => unknown) {
  return async (_url: string, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as MockRpc;
    let result: unknown;
    switch (request.method) {
      case "eth_getTransactionReceipt":
        assert.equal(request.params[0], log.transactionHash);
        result = { status: "0x1", transactionHash: log.transactionHash, blockNumber: log.blockNumber, logs: [log] };
        break;
      case "eth_getBlockByNumber":
        result = block;
        break;
      case "eth_getLogs":
        assert(handleLogs, "A sale without a hedge must never scan downstream logs");
        result = handleLogs(request.params);
        break;
      default:
        assert.fail(`Unexpected RPC request: ${request.method}`);
    }
    return Response.json({ jsonrpc: "2.0", id: request.id, result });
  };
}

test("maker skip decisions read only the Base receipt and block", async ({ mock }) => {
  for (const [digit, decision] of [["1", 0], ["2", 2]] as const) {
    const transaction = hash(digit);
    const rpc = mock.method(globalThis, "fetch", respond(originLog(transaction, decision)));
    const proof = await readProof(transaction, { preset: null, maker: deployments.maker });
    assert.equal(rpc.mock.callCount(), 2);
    assert.equal(proof.origin?.kind, "maker");
    assert.equal(proof.origin?.kind === "maker" && proof.origin.decision, decision);
    assert.equal(proof.reactive, null);
    assert.equal(proof.callback, null);
    rpc.mock.restore();
  }
});

test("a qualifying maker fill scans only its configured contracts using the source transaction and fill ID", async ({ mock }) => {
  const transaction = hash("3");
  const relay = hash("4");
  const callback = hash("5");
  const seen = new Set<string>();
  mock.method(globalThis, "fetch", respond(originLog(transaction, 1), (params) => {
    const filter = params[0] as { address: Address; topics: readonly Hash[] };
    assert.deepEqual(filter.topics.slice(1), [fillId, transaction]);
    seen.add(filter.address);
    if (filter.address === deployments.maker.lasna.reactor) {
      const topics = encodeEventTopics({ abi: [relayEvent], args: { fillId, originTxHash: transaction } });
      return [entry(filter.address, relay, topics, encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint64" }], [amountOut, maxSpend, cutoff]))];
    }
    assert.equal(filter.address, deployments.maker.unichain.vault);
    const topics = encodeEventTopics({ abi: [resultEvent], args: { fillId, originTxHash: transaction } });
    return [entry(filter.address, callback, topics, encodeAbiParameters([{ type: "uint8" }, { type: "uint256" }, { type: "uint256" }], [1, amountOut, 2_010_000_000n]))];
  }));
  const proof = await readProof(transaction, deployments);
  assert.equal(seen.size, 2);
  assert.equal(proof.reactive?.hash, relay);
  assert.deepEqual(proof.callback, { hash: callback, outcome: 1, amountBought: amountOut.toString(), amountSpent: "2010000000", timestamp: 1000 });
});

test("preset decoding stays untagged and a maker event from an unconfigured emitter is rejected", async ({ mock }) => {
  const transaction = hash("6");
  const log = entry(deployments.preset.base.desk, transaction,
    encodeEventTopics({ abi: [presetEvent], args: { fillId, buyer, scenario: 0 } }),
    encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint64" }], [amountOut, proceeds, maxSpend, cutoff]),
  );
  const rpc = mock.method(globalThis, "fetch", respond(log, () => []));
  const proof = await readProof(transaction, deployments);
  assert.equal(proof.origin?.kind, undefined);
  assert.equal(proof.origin?.kind !== "maker" && proof.origin?.scenario, 0);
  rpc.mock.restore();

  const other = hash("7");
  mock.method(globalThis, "fetch", respond(originLog(other, 0, address("9"))));
  await assert.rejects(readProof(other, deployments), (error: unknown) => error instanceof ProofError && error.status === 404);
});
