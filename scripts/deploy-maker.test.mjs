import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertMatchingMakerManifest, assertSeparateMakerFiles, verifyExistingPool } from './deploy-maker.mjs';
import { infra } from './lib/operator.mjs';

test('protects the original manifest and journal from maker deployment writes', () => {
  const legacyPath = '/deployment/web/deployments.json';
  const outputPath = '/deployment/web/maker-deployments.json';
  const legacyStatePath = '/deployment/.fillhedge-deployment.json';
  const statePath = '/deployment/.fillhedge-deployment-maker.json';
  assert.doesNotThrow(() => assertSeparateMakerFiles({ legacyPath, legacyStatePath, outputPath, statePath }));
  assert.throws(() => assertSeparateMakerFiles({ legacyPath, legacyStatePath, outputPath: legacyPath, statePath }), /separate/);
  assert.throws(() => assertSeparateMakerFiles({ legacyPath, legacyStatePath, outputPath, statePath: legacyStatePath }), /separate/);
});

test('reuses only the active 0.30% pool registered for the existing Unichain pair', async () => {
  const token = (digit) => `0x${digit.repeat(40)}`;
  const pair = { demoEth: token('1'), demoUsd: token('2'), pool: token('3') };
  const fake = (pool, liquidity) => ({
    async readContract({ address, functionName, args }) {
      if (functionName === 'liquidity') {
        assert.equal(address, pair.pool);
        return liquidity;
      }
      assert.equal(functionName, 'getPool');
      assert.equal(address, infra.factory);
      assert.deepEqual(args, [pair.demoEth, pair.demoUsd, 3_000]);
      return pool;
    },
  });
  assert.equal(await verifyExistingPool(fake(pair.pool, 100n), pair), 100n);
  await assert.rejects(verifyExistingPool(fake(token('4'), 100n), pair), /does not match/);
  await assert.rejects(verifyExistingPool(fake(pair.pool, 0n), pair), /no active liquidity/);
});

test('allows publishing over the empty build manifest and protects a configured desk', () => {
  const published = { base: { desk: `0x${'1'.repeat(40)}` } };
  assert.doesNotThrow(() => assertMatchingMakerManifest({}, undefined));
  assert.doesNotThrow(() => assertMatchingMakerManifest(published, published));
  assert.throws(() => assertMatchingMakerManifest(published, undefined), /different deployment journal/);
});
