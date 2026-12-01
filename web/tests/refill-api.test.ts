import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeFunctionData, encodeAbiParameters, erc20Abi, isHex, keccak256, padHex, parseAbiParameters, parseTransaction, toEventSelector, toFunctionSelector, toHex, zeroAddress, type Address, type Hash, type Log } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { DEMO_PAYMENT, getRefillDeployment, refillResultEvent, refillTransferEvent, type RefillDeployment } from '../lib/refill-model.ts';
import { decodeRefillOrigin, parseRefillReference, readRefillProof } from '../lib/server/refill-proof.ts';
import { refillDemoReadiness, sendRefillDemo } from '../lib/server/refill-sponsor.ts';

const tokenAddress = '0x1111111111111111111111111111111111111111';
const vault = '0x2222222222222222222222222222222222222222';
const sender = '0x3333333333333333333333333333333333333333';
const recipient = '0x4444444444444444444444444444444444444444';
const txHash = `0x${'a1'.repeat(32)}` as Hash;
const deployment = {
  base: { chainId: 84532, token: tokenAddress, vault, startBlock: '70', callbackProxy: '0x5555555555555555555555555555555555555555' },
  lasna: { chainId: 5318007, reactor: '0x6666666666666666666666666666666666666666', startBlock: '80', system: '0x8888888888888888888888888888888888888888' },
  demo: { wallet: sender, recipient, maxNonce: 24 },
} satisfies RefillDeployment;

function transfer(logIndex: number, from: Address, to: Address, value = 80_000_000n, address: Address = tokenAddress): Log {
  return {
    address,
    topics: [toEventSelector(refillTransferEvent), padHex(from, { size: 32 }), padHex(to, { size: 32 })],
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
    blockHash: `0x${'b1'.repeat(32)}`,
    blockNumber: 88n,
    logIndex,
    transactionHash: txHash,
    transactionIndex: 0,
    removed: false,
  };
}

test('the receipt accepts a configured token payment tagged by its exact log index', () => {
  const logs = [
    transfer(10, sender, vault),
    transfer(11, sender, sender),
    transfer(12, sender, zeroAddress),
    transfer(13, sender, recipient, 0n),
    transfer(14, zeroAddress, recipient),
    transfer(15, sender, recipient, 12n, vault),
    transfer(16, sender, recipient),
  ];
  assert.deepEqual(decodeRefillOrigin(logs, { hash: txHash }, deployment, 88n, 123), {
    hash: txHash, wallet: sender, recipient, amount: '80000000', logIndex: 16, blockNumber: '88', timestamp: 123,
  });
  assert.throws(() => decodeRefillOrigin(logs, { hash: txHash, logIndex: 10 }, deployment, 88n, 123), /No eligible DemoUSD payment/);
});

test('multiple outgoing payments in one transaction require an exact receipt reference', () => {
  const logs = [transfer(4, sender, recipient), transfer(6, sender, recipient, 10n)];
  assert.throws(() => decodeRefillOrigin(logs, { hash: txHash }, deployment, 88n, 123), /more than one payment/);
  assert.equal(decodeRefillOrigin(logs, { hash: txHash, logIndex: 6 }, deployment, 88n, 123).amount, '10');
  assert.deepEqual(parseRefillReference(txHash.toUpperCase().replace(/^0X/, '0x'), '0'), { hash: txHash, logIndex: 0 });
  for (const bad of ['', '-1', '1e3', '9007199254740992']) assert.equal(parseRefillReference(txHash, bad), null);
  assert.equal(parseRefillReference(null, null), null);
});

test('the matching Base refill remains visible during a Lasna receipt lookup failure', async (t) => {
  const payment = transfer(16, sender, recipient);
  const callbackHash: Hash = `0x${'c1'.repeat(32)}`;
  const callbackBlockHash: Hash = `0x${'d1'.repeat(32)}`;
  const [, , , ...resultFields] = refillResultEvent.inputs;
  const callback = {
    ...payment,
    address: vault, blockNumber: 89n, blockHash: callbackBlockHash, transactionHash: callbackHash,
    topics: [toEventSelector(refillResultEvent), txHash, toHex(16, { size: 32 }), padHex(sender, { size: 32 })],
    data: encodeAbiParameters(resultFields, [
      1, 20_000_000n, 100_000_000n, 70_000_000n, 80_000_000n, 1n,
    ]),
  } satisfies Log;
  const log = ({ blockNumber, logIndex, transactionIndex, ...row }: Log) => ({
    ...row, blockNumber: toHex(blockNumber!), logIndex: toHex(logIndex!), transactionIndex: toHex(transactionIndex!),
  });
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const { id, method, params } = await new Request(input, init).json();
    let result: unknown;
    if (method === 'eth_blockNumber') result = '0x900';
    else if (method === 'eth_getBlockByHash' || method === 'eth_getBlockByNumber') result = { timestamp: '0x7b' };
    else if (method === 'eth_getTransactionReceipt') {
      result = { status: '0x1', blockNumber: '0x58', blockHash: payment.blockHash, logs: [log(payment)] };
    } else if (method === 'eth_getLogs' && params[0].address === vault) {
      assert.ok(BigInt(params[0].toBlock) - BigInt(params[0].fromBlock) < 200n, 'Base Sepolia rejects larger log searches');
      assert.deepEqual(params[0].topics.slice(1), [txHash, toHex(16, { size: 32 }), padHex(sender, { size: 32 })]);
      const [signature, origin, index] = callback.topics;
      result = [log({ ...callback, topics: [signature, origin, index, padHex(recipient, { size: 32 })] }), log(callback)];
    } else if (method === 'eth_getLogs' && params[0].address === deployment.lasna.reactor) {
      return new Response('Unavailable', { status: 503 });
    } else assert.fail(`Unexpected RPC call ${method}`);
    return Response.json({ jsonrpc: '2.0', id, result });
  });

  const proof = await readRefillProof({ hash: txHash, logIndex: 16 }, deployment);
  assert.equal(proof.request, null);
  assert.deepEqual(proof.unavailable, ['Reactive Lasna']);
  assert.deepEqual(proof.result, {
    hash: callbackHash, outcome: 1, timestamp: 123, balanceBefore: '20000000', balanceAfter: '100000000',
    reserveAfter: '70000000', amount: '80000000', version: '1',
  });
});

test('the deployment binds the two supported chains and a fixed demo wallet destination', () => {
  assert.deepEqual(getRefillDeployment(deployment), deployment);
  assert.equal(getRefillDeployment({ ...deployment, base: { ...deployment.base, chainId: 8453 } }), null);
  assert.equal(getRefillDeployment({ ...deployment, demo: { ...deployment.demo, recipient: vault } }), null);
  assert.equal(getRefillDeployment({ ...deployment, demo: { ...deployment.demo, maxNonce: 0 } }), null);
});

test('the sponsor requires a funded, registered rule before signing its one fixed payment', () => {
  const state = {
    chainId: 84532, latest: 2, pending: 2, nativeBalance: 1n,
    balance: 100_000_000n, reserve: 80_000_000n,
    rule: { minimum: 25_000_000n, target: 100_000_000n, version: 5n, updatedAtBlock: 71n, enabled: true },
    registration: { version: 5n, fromBlock: 71n, enabled: true },
  };
  assert.deepEqual(refillDemoReadiness(state, 3), { available: true, nonce: 2 });
  for (const change of [
    { chainId: 8453 }, { pending: 3 }, { latest: 3, pending: 3 }, { nativeBalance: 0n },
    { balance: 20_000_000n }, { reserve: 79_999_999n }, { rule: { ...state.rule, enabled: false } },
    { registration: { ...state.registration, version: 4n } },
    { registration: { ...state.registration, fromBlock: 70n } },
  ]) {
    const rejected = refillDemoReadiness({ ...state, ...change }, 3);
    assert.equal(rejected.available, false, JSON.stringify(change, (_, value) => typeof value === 'bigint' ? value.toString() : value));
  }
});

test('the sponsored request broadcasts only the configured Base token payment at the checked nonce', async (t) => {
  const account = privateKeyToAccount(generatePrivateKey());
  const configured = { ...deployment, demo: { ...deployment.demo, wallet: account.address } };
  const calls = new Map([
    [toFunctionSelector('balanceOf(address)'), toHex(100_000_000n, { size: 32 })],
    [toFunctionSelector('reserves(address)'), toHex(80_000_000n, { size: 32 })],
    [toFunctionSelector('rules(address)'), encodeAbiParameters(parseAbiParameters('uint256, uint256, uint256, uint256, bool'), [25_000_000n, 100_000_000n, 1n, 71n, true])],
    [toFunctionSelector('registrations(address)'), encodeAbiParameters(parseAbiParameters('uint256, uint256, bool'), [1n, 71n, true])],
    [toFunctionSelector('getL1Fee(bytes)'), toHex(5_000n, { size: 32 })],
    [toFunctionSelector('transfer(address,uint256)'), toHex(1n, { size: 32 })],
  ]);
  const broadcasts: Hash[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const { id, method, params } = await new Request(input, init).json();
    let result: unknown;
    if (method === 'eth_chainId') result = toHex(configured.base.chainId);
    else if (method === 'eth_blockNumber') result = '0x5a';
    else if (method === 'eth_getTransactionCount') result = '0x2';
    else if (method === 'eth_getBalance') result = toHex(1_000_000_000_000_000n);
    else if (method === 'eth_getBlockByNumber') result = { number: '0x5a', timestamp: '0x7b', baseFeePerGas: '0x10' };
    else if (method === 'eth_maxPriorityFeePerGas' || method === 'eth_gasPrice') result = '0x10';
    else if (method === 'eth_estimateGas') result = '0x8000';
    else if (method === 'eth_call') {
      result = calls.get(params[0].data.slice(0, 10));
      assert.ok(result, `Unexpected call data ${params[0].data}`);
    } else if (method === 'eth_sendRawTransaction') {
      const serialized = params[0];
      assert.ok(isHex(serialized) && serialized.startsWith('0x02'));
      const tx = parseTransaction(serialized as `0x02${string}`);
      assert.equal(tx.chainId, configured.base.chainId);
      assert.equal(tx.nonce, 2);
      assert.equal(tx.to, configured.base.token);
      assert.ok(tx.data);
      assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: tx.data }), { functionName: 'transfer', args: [recipient, DEMO_PAYMENT] });
      result = keccak256(serialized);
      broadcasts.push(keccak256(serialized));
    } else assert.fail(`Unexpected RPC call ${method}`);
    return Response.json({ jsonrpc: '2.0', id, result });
  });

  const result = await sendRefillDemo(configured, account);
  assert.equal(broadcasts.length, 1);
  assert.deepEqual(result, { hash: broadcasts[0] });
});
