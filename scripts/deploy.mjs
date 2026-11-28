import {
  abort, chainIds, contractArtifact, contractCall, envAmount, envInteger, envPath, fileLock, infra,
  loadEnvironment, makeNetworks, plain, reactiveSystem, readJson, requireCode, signingAccount,
  verifyNetworks, viem, walletFor, writeJson,
} from './lib/operator.mjs';
import {
  fee, lookupPool, oneEth, paymentAbi, poolAbi, positionAbi, quoteHedge, quotePrice, saleProceeds,
  standardCap, tokenAbi, tokenAllowance, tokenBalance, verifyPeriphery,
} from './lib/protocol.mjs';
import { initialSqrtPriceX96 } from './lib/pool-price.mjs';
import { deploymentJournal } from './lib/transactions.mjs';

function configuration() {
  const amounts = {
    reactorNative: envAmount('FILLHEDGE_LASNA_REACTOR_NATIVE', '0.75', 18),
    vaultNative: envAmount('FILLHEDGE_UNICHAIN_VAULT_NATIVE', '0.0001', 18),
    sponsorNative: envAmount('FILLHEDGE_BASE_SPONSOR_ETH', '0.0001', 18),
    benchmarkNative: envAmount('FILLHEDGE_BASE_BENCHMARK_ETH', '0.0001', 18),
    vaultUsd: envAmount('FILLHEDGE_VAULT_DEMO_USD', '100000', 6),
    deskEth: envAmount('FILLHEDGE_DESK_DEMO_ETH', '250', 18),
    deskUsd: envAmount('FILLHEDGE_DESK_DEMO_USD', '1000000', 6),
    poolEth: envAmount('FILLHEDGE_POOL_DEMO_ETH', '10000', 18),
    repriceUsd: envAmount('FILLHEDGE_REPRICE_AMOUNT_IN', '400000', 6),
  };
  for (const field of ['reactorNative', 'vaultNative', 'vaultUsd', 'deskEth', 'deskUsd', 'poolEth']) {
    if (amounts[field] === 0n) throw new Error(`${field} must be greater than zero`);
  }
  if (amounts.vaultUsd < standardCap) throw new Error('FILLHEDGE_VAULT_DEMO_USD must cover at least one standard hedge');
  if (amounts.deskEth < oneEth || amounts.deskUsd < 5_000_000_000n) throw new Error('Desk funding must cover at least one fill and one faucet claim');
  return { ...amounts, attempts: envInteger('FILLHEDGE_SPONSOR_ATTEMPTS', 30, 1, 500) };
}

async function checkInfrastructure(networks) {
  await verifyNetworks(networks);
  await Promise.all([
    requireCode(networks.lasna.public, { reactiveSystem }),
    verifyPeriphery(networks.unichain.public),
  ]);
}

async function checkWallets(networks, deployer, sponsor, benchmarkBuyer, config, resume) {
  const balance = (account) => account ? networks.base.public.getBalance({ address: account.address }) : 0n;
  const [sponsorBalance, benchmarkBalance] = await Promise.all([balance(sponsor), balance(benchmarkBuyer)]);
  const shortfall = (account, available, required) => account && available < required ? required - available : 0n;
  const required = {
    base: shortfall(sponsor, sponsorBalance, config.sponsorNative) + shortfall(benchmarkBuyer, benchmarkBalance, config.benchmarkNative),
    lasna: config.reactorNative,
    unichain: config.vaultNative,
  };
  const report = await Promise.all(Object.entries(networks).map(async ([name, { public: client, chain }]) => {
    const [balance, gasPrice] = await Promise.all([client.getBalance({ address: deployer.address }), client.getGasPrice()]);
    const value = resume ? 0n : required[name];
    const hasGas = balance > value && balance - value > gasPrice * 21_000n;
    return [name, {
      chainId: chain.id, balanceWei: balance, configuredTransfersWei: value, gasPriceWei: gasPrice, hasFundsForTransfersAndMinimumGas: hasGas,
    }];
  }));
  return {
    deployer: deployer.address, sponsor: sponsor?.address, benchmarkBuyer: benchmarkBuyer?.address,
    sponsorBaseBalanceWei: sponsorBalance, benchmarkBaseBalanceWei: benchmarkBalance, resume, networks: Object.fromEntries(report),
  };
}

function deploymentContext(networks, deployer, sponsor, benchmarkBuyer, config, artifacts, statePath) {
  const wallets = Object.fromEntries(Object.entries(networks).map(([chain, network]) => [chain, walletFor(network, deployer)]));
  const sponsorWallet = sponsor && walletFor(networks.base, sponsor);
  const settings = {
    chainIds, infra, config, deployer: deployer.address, sponsor: sponsor?.address, benchmarkBuyer: benchmarkBuyer?.address,
    bytecode: Object.fromEntries(Object.entries(artifacts).map(([name, artifact]) => [name, viem.keccak256(artifact.bytecode)])),
  };
  const journal = deploymentJournal(statePath, settings, networks);

  async function deploy(label, network, artifactName, args, value = 0n) {
    const data = viem.encodeDeployData({ ...artifacts[artifactName], args });
    const receipt = await journal.submit(label, network, wallets[network], { data, value });
    if (!receipt.contractAddress) throw new Error(`${label} did not deploy a contract`);
    await requireCode(networks[network].public, { [label]: receipt.contractAddress });
    return { address: viem.getAddress(receipt.contractAddress), block: receipt.blockNumber };
  }

  async function ensure(label, network, minimum, read, buildRequest, wallet = wallets[network]) {
    const available = await read();
    if (available >= minimum) return;
    const steps = journal.state.steps;
    let revision = 1;
    while (steps[`${label}-${revision}`]?.status === 'success') revision++;
    await journal.submit(`${label}-${revision}`, network, wallet, buildRequest(minimum - available));
    if (await read() < minimum) throw new Error(`${label} did not reach its configured minimum`);
  }

  function mint(label, network, token, to, minimum) {
    return ensure(label, network, minimum, () => tokenBalance(networks[network].public, token, to),
      (deficit) => contractCall(token, tokenAbi, 'mint', [to, deficit]));
  }

  function approve(label, network, token, spender, amount, wallet = wallets[network]) {
    return ensure(label, network, amount, () => tokenAllowance(networks[network].public, token, wallet.account.address, spender),
      () => contractCall(token, tokenAbi, 'approve', [spender, amount]), wallet);
  }

  return { networks, deployer, sponsor, sponsorWallet, benchmarkBuyer, config, artifacts, wallets, journal, deploy, ensure, mint, approve };
}

async function deployBase(ctx) {
  const { deploy, config, deployer, mint } = ctx;
  const demoEth = await deploy('base-demo-eth', 'base', 'DemoToken', ['Demo ETH', 'tETH', 18, deployer.address]);
  const demoUsd = await deploy('base-demo-usd', 'base', 'DemoToken', ['Demo USD', 'tUSD', 6, deployer.address]);
  const desk = await deploy('base-quote-desk', 'base', 'QuoteDesk', [demoEth.address, demoUsd.address, deployer.address]);
  await mint('base-desk-eth', 'base', demoEth.address, desk.address, config.deskEth);
  await mint('base-desk-usd', 'base', demoUsd.address, desk.address, config.deskUsd);
  if (ctx.benchmarkBuyer) {
    const { address } = ctx.benchmarkBuyer;
    await ctx.ensure('base-benchmark-gas', 'base', config.benchmarkNative, () => ctx.networks.base.public.getBalance({ address }),
      (value) => ({ to: address, value }));
    await mint('base-benchmark-usd', 'base', demoUsd.address, address, saleProceeds * 50n);
  }
  return {
    demoEth: demoEth.address, demoUsd: demoUsd.address, desk: desk.address, startBlock: desk.block, chainId: chainIds.base,
    sponsor: ctx.sponsor?.address, benchmarkBuyer: ctx.benchmarkBuyer?.address,
  };
}

async function seedPool(ctx, pair) {
  const { address } = ctx.deployer;
  const client = ctx.networks.unichain.public;
  const wallet = ctx.wallets.unichain;
  const ethFirst = pair.demoEth.toLowerCase() < pair.demoUsd.toLowerCase();
  const [token0, token1] = ethFirst ? [pair.demoEth, pair.demoUsd] : [pair.demoUsd, pair.demoEth];
  const usd = ctx.config.poolEth * quotePrice / oneEth;
  const [amount0Desired, amount1Desired] = ethFirst ? [ctx.config.poolEth, usd] : [usd, ctx.config.poolEth];
  const [unit0, unit1] = ethFirst ? [oneEth, quotePrice] : [quotePrice, oneEth];
  const sqrtPriceX96 = initialSqrtPriceX96(unit0, unit1);
  await ctx.journal.submit('unichain-init-pool', 'unichain', wallet, contractCall(infra.positionManager, positionAbi,
    'createAndInitializePoolIfNecessary', [token0, token1, fee, sqrtPriceX96]));
  const pool = await lookupPool(client, token0, token1);
  await requireCode(client, { pool });

  if (ctx.journal.state.steps['unichain-seed-pool']?.status !== 'success') {
    const [price] = await client.readContract({ address: pool, abi: poolAbi, functionName: 'slot0' });
    if (price !== sqrtPriceX96) throw new Error('V3 pool price changed before the initial liquidity mint');
    await ctx.mint('unichain-pool-token0', 'unichain', token0, address, amount0Desired);
    await ctx.mint('unichain-pool-token1', 'unichain', token1, address, amount1Desired);
    await ctx.approve('unichain-pool-approval0', 'unichain', token0, infra.positionManager, amount0Desired);
    await ctx.approve('unichain-pool-approval1', 'unichain', token1, infra.positionManager, amount1Desired);
    const { timestamp } = await client.getBlock({ blockTag: 'latest' });
    const lowerBound = (amount) => amount * 9_950n / 10_000n;
    await ctx.journal.submit('unichain-seed-pool', 'unichain', wallet, contractCall(infra.positionManager, positionAbi, 'mint', [{
      token0, token1, fee, tickLower: -887_220, tickUpper: 887_220, amount0Desired, amount1Desired,
      amount0Min: lowerBound(amount0Desired), amount1Min: lowerBound(amount1Desired), recipient: address, deadline: timestamp + 600n,
    }]));
  }

  const liquidity = await client.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' });
  if (liquidity === 0n) throw new Error('V3 pool has no active liquidity');
  return pool;
}

async function fundCallback(ctx, network, provider, target, minimum) {
  const client = ctx.networks[network].public;
  const readDebt = () => client.readContract({ address: provider, abi: paymentAbi, functionName: 'debt', args: [target] });
  const debt = await readDebt();
  if (debt > 0n) {
    const revised = Object.keys(ctx.journal.state.steps).filter((step) => step.startsWith(`${network}-debt-`)).length + 1;
    await ctx.journal.submit(`${network}-debt-${revised}`, network, ctx.wallets[network], {
      ...contractCall(provider, paymentAbi, 'depositTo', [target]), value: debt,
    });
  }
  await ctx.ensure(`${network}-native`, network, minimum, () => client.getBalance({ address: target }),
    (value) => ({ to: target, value }));
  const [balance, remainingDebt, reserves] = await Promise.all([
    client.getBalance({ address: target }), readDebt(),
    client.readContract({ address: provider, abi: paymentAbi, functionName: 'reserves', args: [target] }),
  ]);
  if (remainingDebt !== 0n) throw new Error(`${network} service reports outstanding debt for ${target}`);
  return { balance, reserves };
}

async function provisionSponsor(ctx, base) {
  if (!ctx.sponsor) return;
  const { address } = ctx.sponsor;
  const client = ctx.networks.base.public;
  const allowance = saleProceeds * BigInt(ctx.config.attempts);
  await ctx.ensure('base-sponsor-gas', 'base', ctx.config.sponsorNative, () => client.getBalance({ address }),
    (value) => ({ to: address, value }));
  await ctx.mint('base-sponsor-usd', 'base', base.demoUsd, address, allowance);
  await ctx.approve('base-sponsor-approval', 'base', base.demoUsd, base.desk, allowance, ctx.sponsorWallet);
  const approvedNonce = await client.getTransactionCount({ address, blockTag: 'pending' });
  return ctx.journal.state.sponsorSettings ?? { address, maxNonce: approvedNonce + ctx.config.attempts };
}

async function deploy(ctx) {
  const { networks, config, deployer, deploy, journal, artifacts } = ctx;
  const base = await deployBase(ctx);
  const reactor = await deploy('lasna-reactor', 'lasna', 'HedgeReactor', [
    BigInt(chainIds.base), base.desk, BigInt(chainIds.unichain), deployer.address,
  ], config.reactorNative);
  const demoEth = await deploy('unichain-demo-eth', 'unichain', 'DemoToken', ['Demo ETH', 'tETH', 18, deployer.address]);
  const demoUsd = await deploy('unichain-demo-usd', 'unichain', 'DemoToken', ['Demo USD', 'tUSD', 6, deployer.address]);
  const vault = await deploy('unichain-hedge-vault', 'unichain', 'HedgeVault', [
    infra.callbackProxy, reactor.address, infra.router, demoEth.address, demoUsd.address, deployer.address,
  ], config.vaultNative);
  await ctx.mint('unichain-vault-usd', 'unichain', demoUsd.address, vault.address, config.vaultUsd);
  const pair = { demoEth: demoEth.address, demoUsd: demoUsd.address };
  const pool = await seedPool(ctx, pair);
  await ctx.mint('unichain-reprice-usd', 'unichain', demoUsd.address, deployer.address, config.repriceUsd);
  const readCallback = () => networks.lasna.public.readContract({ address: reactor.address, abi: artifacts.HedgeReactor.abi, functionName: 'callback' });
  if (await readCallback() === viem.zeroAddress) {
    await journal.submit('lasna-set-callback', 'lasna', ctx.wallets.lasna, contractCall(reactor.address, artifacts.HedgeReactor.abi, 'setCallback', [vault.address]));
  }
  const callback = await readCallback();
  if (!viem.isAddressEqual(callback, vault.address)) throw new Error(`Reactor callback points to ${callback}, expected ${vault.address}`);
  const reactorFunding = await fundCallback(ctx, 'lasna', reactiveSystem, reactor.address, config.reactorNative);
  const vaultFunding = await fundCallback(ctx, 'unichain', infra.callbackProxy, vault.address, config.vaultNative);
  const cost = await quoteHedge(networks.unichain.public, pair);
  if (!journal.state.manifest && cost > standardCap) throw new Error('Initial V3 quote exceeds the standard fill cap');
  const sponsorSettings = await provisionSponsor(ctx, base);

  const manifest = {
    base,
    lasna: { reactor: reactor.address, startBlock: reactor.block, chainId: chainIds.lasna, system: reactiveSystem },
    unichain: { ...pair, vault: vault.address, pool, startBlock: vault.block, chainId: chainIds.unichain, fee, ...infra },
    fundingAtVerification: { reactorNative: reactorFunding, vaultNative: vaultFunding, vaultDemoUsd: config.vaultUsd, v3ExactOutputQuoteDemoUsd: cost },
    transactions: Object.fromEntries(Object.entries(journal.state.steps)
      .filter(([, step]) => step.status === 'success').map(([name, step]) => [name, step.transactionHash])),
  };
  return { manifest, sponsorSettings };
}

async function main() {
  loadEnvironment();
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('Usage: node scripts/deploy.mjs [--check]');
    return;
  }
  if (args.length > 1 || (args.length && args[0] !== '--check')) throw new Error('Usage: node scripts/deploy.mjs [--check]');
  const deployer = signingAccount('FILLHEDGE_PRIVATE_KEY');
  const sponsor = signingAccount('FILLHEDGE_SPONSOR_PRIVATE_KEY', true);
  const benchmarkBuyer = signingAccount('FILLHEDGE_BENCHMARK_PRIVATE_KEY', true);
  if (sponsor && viem.isAddressEqual(sponsor.address, deployer.address)) throw new Error('Sponsor and deployer must use separate accounts');
  if (benchmarkBuyer && [deployer, sponsor].some((account) => account && viem.isAddressEqual(account.address, benchmarkBuyer.address))) {
    throw new Error('Benchmark buyer must use an account distinct from the deployer and sponsor');
  }
  const config = configuration();
  const networks = makeNetworks();
  const statePath = envPath('FILLHEDGE_DEPLOY_STATE', '.fillhedge-deployment.json');
  const manifestPath = envPath('FILLHEDGE_DEPLOYMENTS_PATH', 'web/deployments.json');
  if (statePath === manifestPath) throw new Error('Deployment journal and public manifest require separate files');
  await checkInfrastructure(networks);
  const resume = Object.keys(readJson(statePath, true)?.steps ?? {}).length > 0;
  const report = await checkWallets(networks, deployer, sponsor, benchmarkBuyer, config, resume);
  console.log(JSON.stringify(plain(report), null, 2));
  const funded = Object.values(report.networks).every((network) => network.hasFundsForTransfersAndMinimumGas);
  if (!funded && (!resume || args.length)) throw new Error('At least one deployer account has insufficient native funds');
  if (args.length) return;

  const unlock = fileLock(statePath);
  try {
    const artifacts = Object.fromEntries(['DemoToken', 'QuoteDesk', 'HedgeReactor', 'HedgeVault'].map((name) => [name, contractArtifact(name)]));
    const ctx = deploymentContext(networks, deployer, sponsor, benchmarkBuyer, config, artifacts, statePath);
    await ctx.journal.recover();
    const { manifest, sponsorSettings } = await deploy(ctx);
    ctx.journal.complete(manifest, sponsorSettings);
    writeJson(manifestPath, manifest);
    console.log(`Funded deployment written to ${manifestPath}`);
    if (sponsorSettings) console.log(`FILLHEDGE_SPONSOR_MAX_NONCE=${sponsorSettings.maxNonce}`);
  } finally {
    unlock();
  }
}

main().catch(abort);
