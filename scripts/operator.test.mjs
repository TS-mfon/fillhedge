import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { measureTrial, prepareOrigin } from './lib/observe.mjs';
import { envAmount, envInteger, fileLock, infra, readJson, verifyNetworks, viem, writeJson } from './lib/operator.mjs';
import { deskAbi, quoteHedge, readDeployments, verifyPeriphery } from './lib/protocol.mjs';
import { classifyTrial, summarizeTrials } from './lib/results.mjs';
import { initialSqrtPriceX96 } from './lib/pool-price.mjs';
import { deploymentJournal, signTransaction } from './lib/transactions.mjs';

test('encodes the pool price from ERC-20 units in either token order', () => {
  const q96 = 2n ** 96n;
  const ethUnits = 10n ** 18n;
  const usdUnits = 2_000n * 10n ** 6n;
  for (const [unit0, unit1] of [[ethUnits, usdUnits], [usdUnits, ethUnits]]) {
    const sqrt = initialSqrtPriceX96(unit0, unit1);
    assert.ok(sqrt * sqrt * unit0 <= q96 * q96 * unit1);
    assert.ok((sqrt + 1n) ** 2n * unit0 > q96 * q96 * unit1);
  }
});

test('signs Lasna type-2 transactions with its minimum priority fee', async () => {
  const account = { address: viem.zeroAddress };
  for (const [id, tip, expectedTip, expectedCap] of [
    [5318007, undefined, 1n, 240_000_000_001n],
    [5318007, 0n, 1n, 240_000_000_001n],
    [5318007, 5n, 5n, 240_000_000_000n],
    [84532, 0n, 0n, 240_000_000_000n],
  ]) {
    const prepared = { nonce: 0, maxFeePerGas: 240_000_000_000n, maxPriorityFeePerGas: tip };
    const wallet = {
      account, chain: { id },
      prepareTransactionRequest: async () => prepared,
      async signTransaction(signed) {
        assert.equal(signed.maxPriorityFeePerGas, expectedTip);
        assert.equal(signed.maxFeePerGas, expectedCap);
        return '0x1234';
      },
    };
    await signTransaction(wallet, {});
    assert.equal(prepared.maxPriorityFeePerGas, tip);
  }
});

test('reconciles the three chains by fill ID before accepting an outcome', () => {
  const trial = {
    base: { status: 'observed', event: { fillId: '0x01', amountOut: '10', maxSpend: '20', deadline: '50' } },
    lasna: { status: 'observed', event: { fillId: '0x01', amountOut: '10', maxSpend: '20', deadline: '50' } },
    unichain: { status: 'observed', event: { fillId: '0x01', outcome: 4, amountBought: '0', amountSpent: '0' } },
  };
  assert.equal(classifyTrial(trial), 'swap_rejected');
  const wrongResult = { ...trial.unichain, event: { ...trial.unichain.event, fillId: '0x02' } };
  assert.equal(classifyTrial({ ...trial, unichain: wrongResult }), 'inconsistent_evidence');
});

test('reports raw clock skew and timeouts alongside observed p50 and p95', () => {
  const trial = (outcome, observed, origin, destination) => ({
    outcome,
    base: { observedAfterSubmitMs: 10, blockTimestamp: origin },
    unichain: { observedAfterSubmitMs: 10 + observed, blockTimestamp: destination },
  });
  const summary = summarizeTrials([
    trial('executed', 1_000, '100', '104'),
    trial('executed', 8_000, '200', '199'),
    trial('swap_rejected', 4_000, '300', '304'),
    { outcome: 'timeout', base: { status: 'observed' }, lasna: { status: 'timeout' }, unichain: { status: 'timeout' } },
  ]);
  assert.equal(summary.outcomes.executed, 2);
  assert.equal(summary.outcomes.swap_rejected, 1);
  assert.equal(summary.outcomes.timeout, 1);
  assert.equal(summary.outcomes.expired, 0);
  assert.deepEqual(summary.observerMs.originToDestination, { count: 3, p50: 4_000, p95: 8_000, negativeCount: 0 });
  assert.deepEqual(summary.blockClockSeconds.originToDestination, { count: 3, p50: 4, p95: 4, negativeCount: 1 });
  assert.deepEqual(summary.observerWithinFiveSeconds, { results: 2, executed: 1, trials: 4, resultsPercentage: 50, executedPercentage: 25 });
  assert.deepEqual(summary.timeoutsByChain, { base: 0, lasna: 1, unichain: 1 });
});

test('resumes an uncertain broadcast with the same signed transaction and clears it from the journal', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fillhedge-journal-test-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const path = join(directory, 'pending.json');
  const account = viem.getAddress('0x0000000000000000000000000000000000000001');
  const body = '0x123456';
  const hash = viem.keccak256(body);
  let broadcasts = 0;
  let signatures = 0;
  const wallet = {
    account: { address: account },
    prepareTransactionRequest: async () => ({ nonce: 13 }),
    signTransaction: async () => { signatures++; return body; },
  };
  const client = {
    getTransactionReceipt: async () => { throw new viem.TransactionReceiptNotFoundError({ hash }); },
    async sendRawTransaction({ serializedTransaction }) {
      assert.equal(serializedTransaction, body);
      if (++broadcasts === 1) throw new Error('The RPC returned no response');
      return hash;
    },
    async waitForTransactionReceipt() {
      if (broadcasts === 1) throw new Error('Timed out');
      return { status: 'success', blockNumber: 42n, contractAddress: account };
    },
  };
  const config = { owner: account };
  const networks = { base: { public: client } };
  const journal = deploymentJournal(path, config, networks);
  await assert.rejects(journal.submit('deploy-test-contract', 'base', wallet, {}), /Rerun with the same state file/);
  const pending = readJson(path).steps['deploy-test-contract'];
  assert.equal(pending.transactionHash, hash);
  assert.equal(pending.status, 'pending');
  assert.equal(statSync(path).mode & 0o777, 0o600);

  const resumed = deploymentJournal(path, config, networks);
  await resumed.recover();
  const receipt = await resumed.submit('deploy-test-contract', 'base', wallet, {});
  assert.equal(receipt.status, 'success');
  assert.equal(receipt.serialized, undefined);
  assert.equal(receipt.transactionHash, hash);
  assert.equal(receipt.blockNumber, '42');
  assert.equal(signatures, 1);
});

test('observes a mined origin and both downstream events using the signed origin hash', async () => {
  const address = (digit) => `0x${digit.repeat(40)}`;
  const bytes = (digit) => `0x${digit.repeat(64)}`;
  const buyer = { address: address('1') };
  const desk = address('2');
  const reactor = address('3');
  const vault = address('4');
  const fillId = bytes('5');
  const amountOut = 1_000n;
  const saleProceeds = 2_050n;
  const maxSpend = 2_030n;
  const deadline = 500n;
  const serialized = '0xfeeded';
  const originTxHash = viem.keccak256(serialized);
  const floor = 100n;
  const originLog = {
    address: desk,
    transactionHash: originTxHash,
    blockHash: bytes('6'),
    blockNumber: floor,
    logIndex: 5,
    data: viem.encodeAbiParameters([
      { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint64' },
    ], [amountOut, saleProceeds, maxSpend, deadline]),
    topics: viem.encodeEventTopics({ abi: deskAbi, eventName: 'QuoteFilled', args: { fillId, buyer: buyer.address, scenario: 0 } }),
  };
  let accepted = false;
  const base = {
    async getTransactionReceipt({ hash }) {
      assert.equal(hash, originTxHash);
      if (!accepted) throw new viem.TransactionReceiptNotFoundError({ hash });
      return { ...originLog, status: 'success', logs: [originLog], gasUsed: 1n };
    },
    getBlock: async () => ({ timestamp: 490n }),
    async sendRawTransaction({ serializedTransaction }) {
      assert.equal(serializedTransaction, serialized);
      accepted = true;
      return originTxHash;
    },
  };
  function downstream(target, txDigit, timestamp, payload) {
    return {
      getBlock: async () => ({ timestamp }),
      getBlockNumber: async () => floor,
      async getLogs({ address: watchedAddress, fromBlock, args }) {
        assert.equal(watchedAddress, target);
        assert.equal(fromBlock, floor);
        assert.equal(args.originTxHash, originTxHash);
        if (!accepted) return [];
        return [{ transactionHash: bytes(txDigit), blockHash: bytes('9'), blockNumber: floor + 1n, logIndex: 2,
          args: { fillId, originTxHash, ...payload } }];
      },
    };
  }
  const lasna = downstream(reactor, '7', 491n, { amountOut, maxSpend, deadline });
  const unichain = downstream(vault, '8', 492n, { outcome: 1, amountBought: amountOut, amountSpent: 2_000n });
  const baseWallet = {
    account: buyer,
    async prepareTransactionRequest({ to, data }) {
      assert.equal(to, desk);
      assert.deepEqual(viem.decodeFunctionData({ abi: deskAbi, data }), { functionName: 'fillQuote', args: [0] });
      return { nonce: 1 };
    },
    signTransaction: async () => serialized,
  };
  const trial = await measureTrial({
    buyer, baseWallet, timeoutMs: 500, pollMs: 1,
    networks: { base: { public: base }, lasna: { public: lasna }, unichain: { public: unichain } },
    deployments: { base: { desk }, lasna: { reactor }, unichain: { vault } },
  }, 1, 0);

  assert.equal(trial.outcome, 'executed');
  assert.deepEqual([trial.base.transactionHash, trial.lasna.transactionHash, trial.unichain.transactionHash], [originTxHash, bytes('7'), bytes('8')]);
  assert.deepEqual([trial.base.blockTimestamp, trial.lasna.blockTimestamp, trial.unichain.blockTimestamp], ['490', '491', '492']);
});

test('rejects a benchmark configuration that pays the origin buyer their own DemoUSD', async () => {
  const maker = '0x0000000000000000000000000000000000000001';
  const client = {
    getBalance: async () => 10n ** 18n,
    readContract: async ({ functionName }) => functionName === 'maker' ? maker : 10n ** 27n,
  };
  await assert.rejects(prepareOrigin({
    buyer: { address: maker },
    networks: { base: { public: client } },
    deployments: { base: { desk: maker, demoUsd: maker, demoEth: maker } },
  }, 30), /distinct from the quote desk maker/);
});

test('rejects a misrouted chain before signing and requires the official V3 periphery factory', async () => {
  const base = { chain: { id: 84532, name: 'Base Sepolia' }, public: { getChainId: async () => 84532 } };
  await verifyNetworks({ base });
  const misrouted = { ...base, public: { getChainId: async () => 1301 } };
  await assert.rejects(verifyNetworks({ base: misrouted }), /returned chain ID 1301/);

  const v3 = (factory) => ({
    async getCode() { return '0xab'; },
    async readContract({ functionName }) { return functionName === 'feeAmountTickSpacing' ? 60 : factory; },
  });
  await verifyPeriphery(v3(infra.factory));
  await assert.rejects(verifyPeriphery(v3(viem.zeroAddress)), /official V3 factory/);
  const pair = { demoUsd: infra.router, demoEth: infra.positionManager };
  const amountIn = await quoteHedge({
    async simulateContract({ address, functionName, args }) {
      assert.equal(address, infra.quoter);
      assert.equal(functionName, 'quoteExactOutputSingle');
      assert.deepEqual(args, [{ tokenIn: pair.demoUsd, tokenOut: pair.demoEth, amount: 10n ** 18n, fee: 3_000, sqrtPriceLimitX96: 0n }]);
      return { result: [2_006_000_000n] };
    },
  }, pair);
  assert.equal(amountIn, 2_006_000_000n);
});

test('protects a configured manifest path from concurrent writers and validates deployment addresses', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'fillhedge-manifest-test-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const path = join(directory, 'manifest.json');
  const variable = 'FILLHEDGE_BENCHMARK_DEPLOYMENTS';
  const original = process.env[variable];
  process.env[variable] = path;
  t.after(() => {
    if (original === undefined) delete process.env[variable];
    else process.env[variable] = original;
  });
  const unlock = fileLock(path);
  assert.throws(() => fileLock(path), /check its PID/);
  writeJson(path, { base: { chainId: 8453 } });
  assert.throws(readDeployments, /wrong chain ID for base/);
  writeJson(path, { base: { chainId: 84532 } });
  assert.throws(readDeployments, /no valid base.desk/);
  unlock();
  fileLock(path)();
});

test('uses exact decimal amounts and rejects malformed budgets', () => {
  const unused = 'FILLHEDGE_TEST_ONLY_VALIDATION_PLACEHOLDER';
  assert.equal(envAmount(unused, '0.000100', 6), 100n);
  assert.equal(envInteger(unused, 30), 30);
  assert.throws(() => envAmount(unused, '0.0000001', 6), /up to 6 fractional digits/);
  assert.throws(() => envInteger(unused, 0), /must be an integer between/);
});
