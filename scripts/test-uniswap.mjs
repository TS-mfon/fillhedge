import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const artifacts = [
  ['FACTORY', 'v3-factory', 'v3-core@1.0.0', 'UniswapV3Factory', '599479f60ebb056804aff7b2d05bdd0830ddbb1fdfaa0b6c62c02294ca7188b0'],
  ['POSITION_MANAGER', 'v3-position-manager', 'v3-periphery@1.0.0', 'NonfungiblePositionManager', 'bb4f9f1ca393293831e73db52c5425cc336b49dbda2cd9cd2708c4c885221675'],
  ['ROUTER', 'swap-router', 'swap-router-contracts@1.1.0', 'SwapRouter02', '210a7bf29f26de9f45d35dac1214943eca41c3a002007dd6a0e1aa870bf2d2d1'],
];

async function fixture([key, label, version, name, digest]) {
  const fixtureDir = process.env.FILLHEDGE_UNISWAP_FIXTURES;
  const url = `https://cdn.jsdelivr.net/npm/@uniswap/${version}/artifacts/contracts/${name}.sol/${name}.json`;
  let body;
  if (fixtureDir) {
    body = await readFile(resolve(fixtureDir, `.fillhedge-fixture-${label}.json`));
  } else {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Uniswap ${name} fixture download failed (${response.status})`);
    body = Buffer.from(await response.arrayBuffer());
  }

  if (createHash('sha256').update(body).digest('hex') !== digest) throw new Error(`Unexpected ${name} artifact hash`);
  return [`FILLHEDGE_V3_${key}_BYTECODE`, JSON.parse(body).bytecode];
}

try {
  const env = { ...process.env, ...Object.fromEntries(await Promise.all(artifacts.map(fixture))) };
  const run = spawnSync(env.FORGE || 'forge', ['test', '--root', 'contracts', '--match-contract', 'UniswapV3Test', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env,
  });
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
