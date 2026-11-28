import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstBlockAtOrAfter } from '../lib/server/blocks.ts';
import { createRateLimit, parseScenario, readScenarioBody, sponsorNonce } from '../lib/server/demo-policy.ts';

test('only the two preset fills are available to the sponsor', () => {
  assert.equal(parseScenario({ scenario: 0 }), 0);
  assert.equal(parseScenario({ scenario: 1 }), 1);
  for (const body of [null, [], { scenario: '0' }, { scenario: 2 }, { scenario: 0, value: 1 }]) {
    assert.equal(parseScenario(body), null);
  }
});

test('read at most the supported JSON body size before parsing a scenario', async () => {
  assert.equal(await readScenarioBody(new Response('{"scenario":1}').body), 1);
  assert.equal(await readScenarioBody(new Response(' '.repeat(65) + '{"scenario":0}').body), null);
  assert.equal(await readScenarioBody(new Response('invalid').body), null);
  assert.equal(await readScenarioBody(null), null);
});

test('sponsor signs only below its absolute nonce ceiling with no pending fill', () => {
  assert.deepEqual(sponsorNonce(6, 6, 7), { nonce: 6 });
  assert.deepEqual(sponsorNonce(7, 7, 7), { error: 'exhausted' });
  assert.deepEqual(sponsorNonce(4, 5, 7), { error: 'pending' });
  assert.deepEqual(sponsorNonce(5, 4, 7), { error: 'pending' });
});

test('a judge can run each preset before the rate window resets', () => {
  const allow = createRateLimit(2, 15_000);
  assert.equal(allow('judge-a', 1), true);
  assert.equal(allow('judge-a', 2), true);
  assert.equal(allow('judge-a', 3), false);
  assert.equal(allow('judge-b', 3), true);
  assert.equal(allow('judge-a', 15_001), true);
});

test('evidence scan starts at the first block with a matching timestamp', async () => {
  const timestamps = new Map([[5n, 40n], [6n, 41n], [7n, 41n], [8n, 42n], [9n, 44n]]);
  const getTime = async (number) => timestamps.get(number);
  assert.equal(await firstBlockAtOrAfter(5n, 9n, 41n, getTime), 6n);
  assert.equal(await firstBlockAtOrAfter(5n, 9n, 39n, getTime), 5n);
  assert.equal(await firstBlockAtOrAfter(5n, 9n, 45n, getTime), 9n);
});
