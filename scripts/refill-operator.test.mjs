import assert from 'node:assert/strict';
import { test } from 'node:test';
import { viem } from './lib/operator.mjs';
import { paymentEvent, sponsorBudget, verifyRefillOutcome } from './lib/refill.mjs';

const address = (digit) => `0x${digit.repeat(40)}`;
const bytes = (digit) => `0x${digit.repeat(64)}`;
const [wallet, recipient, token, vault] = ['1', '2', '3', '4'].map(address);
const hash = bytes('a');

function transferLog(from, to, value, options = {}) {
  const abi = viem.parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);
  return {
    address: token, transactionHash: hash, logIndex: 14, blockNumber: 58n, blockHash: bytes('b'),
    topics: viem.encodeEventTopics({ abi, eventName: 'Transfer', args: { from, to } }),
    data: viem.encodeAbiParameters([{ type: 'uint256' }], [value]),
    ...options,
  };
}

test('derives the exclusive sponsor ceiling from the mined setup nonce and pre-funds every payment', () => {
  assert.deepEqual(sponsorBudget(2, 30), { maxNonce: 33, reserve: 2_400_000_000n });
  assert.throws(() => sponsorBudget(Number.MAX_SAFE_INTEGER, 1), /Invalid sponsor nonce budget/);
});

test('correlates the payment to the exact ERC-20 event and block log index', () => {
  const event = transferLog(wallet, recipient, 80n);
  const receipt = { status: 'success', transactionHash: hash, logs: [transferLog(wallet, recipient, 80n, { address: vault }), event] };
  assert.equal(paymentEvent(receipt, token, wallet, recipient, 80n).logIndex, 14);
  assert.throws(() => paymentEvent(receipt, token, wallet, recipient, 81n), /payment event/);
  assert.throws(() => paymentEvent({ ...receipt, logs: [event, event] }, token, wallet, recipient, 80n), /payment event/);
  assert.throws(() => paymentEvent({ ...receipt, status: 'reverted' }, token, wallet, recipient, 80n), /payment event/);
});

test('accepts only a correlated refill with an exact vault payment, and verifies zero-spend results', () => {
  const origin = paymentEvent({ status: 'success', transactionHash: hash, logs: [transferLog(wallet, recipient, 80n)] }, token, wallet, recipient, 80n);
  const identity = { originTxHash: hash, originLogIndex: 14n, wallet, version: 1n };
  const request = { args: { ...identity, originBlock: 58n } };
  const expected = { version: 1n, outcome: 1, balanceBefore: 20n, balanceAfter: 100n, reserveAfter: 80n, amount: 80n };
  const result = { args: { ...identity, ...expected } };
  const logs = [transferLog(vault, wallet, 80n)];
  assert.doesNotThrow(() => verifyRefillOutcome({ origin, request, result, logs, token, vault }, expected));
  assert.throws(() => verifyRefillOutcome({ origin, request, result, logs: [], token, vault }, expected), /vault token transfers/);
  assert.throws(() => verifyRefillOutcome({ origin, request: { args: { ...request.args, originBlock: 57n } }, result, logs, token, vault }, expected), /correlation/);

  const skip = { ...expected, outcome: 3, balanceAfter: 20n, reserveAfter: 60n, amount: 0n };
  const skippedResult = { args: { ...identity, ...skip } };
  assert.doesNotThrow(() => verifyRefillOutcome({ origin, request, result: skippedResult, logs: [], token, vault }, skip));
  assert.throws(() => verifyRefillOutcome({ origin, request, result: skippedResult, logs, token, vault }, skip), /vault token transfers/);
});
