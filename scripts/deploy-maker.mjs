import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  abort, chainIds, contractArtifact, contractCall, envAmount, envPath, fileLock, infra,
  loadEnvironment, makeNetworks, plain, reactiveSystem, readJson, requireCode, root,
  signingAccount, verifyNetworks, viem, walletFor, writeJson,
} from './lib/operator.mjs';
import {
  fee, lookupPool, oneEth, paymentAbi, poolAbi, quoteHedge, tokenAbi, tokenBalance, verifyPeriphery,
} from './lib/protocol.mjs';
import { deploymentJournal } from './lib/transactions.mjs';

const issuerAbi = viem.parseAbi(['function issuer() view returns (address)']);
const artifactNames = ['MakerQuoteDesk', 'MakerHedgeReactor', 'MakerHedgeVault'];

export function assertSeparateMakerFiles({ legacyPath, legacyStatePath, statePath, outputPath }) {
  const inputPaths = new Set([resolve(legacyPath), resolve(legacyStatePath), resolve(root, 'web/deployments.json')]);
  if (inputPaths.has(resolve(statePath)) || inputPaths.has(resolve(outputPath)) || resolve(statePath) === resolve(outputPath)) {
    throw Error('Maker output and journal must use separate paths from the existing FillHedge deployment');
  }
}

export function assertMatchingMakerManifest(previous, journalManifest) {
  if (previous === undefined || (previous && Object.getPrototypeOf(previous) === Object.prototype && !Object.keys(previous).length)) return;
  const configuredDesk = previous?.base?.desk;
  const journalDesk = journalManifest?.base?.desk;
  if (!viem.isAddress(configuredDesk ?? '') || !viem.isAddress(journalDesk ?? '') || !viem.isAddressEqual(configuredDesk, journalDesk)) {
    throw Error('The existing maker manifest belongs to a different deployment journal');
  }
}

function configuration() {
  const config = {
    baseFaucet: envAmount('FILLHEDGE_MAKER_BASE_FAUCET_DEMO_ETH', '50', 18),
    vaultFaucet: envAmount('FILLHEDGE_MAKER_VAULT_FAUCET_DEMO_USD', '125000', 6),
    reactorFunding: envAmount('FILLHEDGE_MAKER_LASNA_NATIVE', '0.75', 18),
    vaultFunding: envAmount('FILLHEDGE_MAKER_UNICHAIN_NATIVE', '0.0001', 18),
  };
  if (config.baseFaucet < 2n * oneEth || config.vaultFaucet < 5_000n * 10n ** 6n) {
    throw Error('Each maker faucet must cover at least one demo claim');
  }
  if (!config.reactorFunding || !config.vaultFunding) throw Error('Both callback contracts need native funding');
  return config;
}

function legacyDeployment(path) {
  const manifest = readJson(path, true);
  const keys = { base: ['demoEth', 'demoUsd'], unichain: ['demoEth', 'demoUsd', 'pool'] };
  return Object.fromEntries(Object.entries(keys).map(([name, fields]) => {
    const chain = manifest?.[name];
    if (chain?.chainId !== chainIds[name]) throw Error(`${path} does not identify the existing ${name} testnet deployment`);
    const addresses = fields.map((field) => {
      const address = chain[field];
      if (typeof address !== 'string' || !viem.isAddress(address) || viem.isAddressEqual(address, viem.zeroAddress)) {
        throw Error(`${path} is missing an existing ${name}.${field} address`);
      }
      return [field, viem.getAddress(address)];
    });
    return [name, Object.fromEntries(addresses)];
  }));
}

export async function verifyExistingPool(client, pair) {
  const pool = await lookupPool(client, pair.demoEth, pair.demoUsd);
  if (!viem.isAddressEqual(pool, pair.pool)) throw Error('The existing pool does not match the official V3 factory');
  const liquidity = await client.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' });
  if (!liquidity) throw Error('The existing pool has no active liquidity');
  return liquidity;
}

async function verifyIssuer(client, token, signer) {
  const issuer = await client.readContract({ address: token, abi: issuerAbi, functionName: 'issuer' });
  if (!viem.isAddressEqual(issuer, signer)) throw Error(`The configured signer cannot mint demo tokens at ${token}`);
}

async function preflight(networks, signer, legacy, config, resuming) {
  await verifyNetworks(networks);
  const base = networks.base.public;
  const uni = networks.unichain.public;
  await Promise.all([
    requireCode(base, legacy.base), requireCode(networks.lasna.public, { reactiveSystem }),
    requireCode(uni, legacy.unichain), verifyPeriphery(uni),
    verifyIssuer(base, legacy.base.demoEth, signer.address), verifyIssuer(uni, legacy.unichain.demoUsd, signer.address),
  ]);
  const liquidity = await verifyExistingPool(uni, legacy.unichain);
  const uncapturedTransfers = { base: 0n, lasna: config.reactorFunding, unichain: config.vaultFunding };
  const balances = await Promise.all(Object.entries(networks).map(async ([name, {public: client}]) => {
    const [nativeWei, gasPriceWei] = await Promise.all([client.getBalance({ address: signer.address }), client.getGasPrice()]);
    const minimumNativeWei = (resuming ? 0n : uncapturedTransfers[name]) + 21_000n * gasPriceWei;
    return [name, { chainId: chainIds[name], nativeWei, gasPriceWei, minimumNativeWei, funded: nativeWei >= minimumNativeWei && nativeWei > 0n }];
  }));
  return { signer: signer.address, reuses: legacy, liquidity, networks: Object.fromEntries(balances) };
}

async function verifyPayment(client, provider, contract, minimum) {
  const [balance, debt, reserves] = await Promise.all([
    client.getBalance({ address: contract }),
    client.readContract({ address: provider, abi: paymentAbi, functionName: 'debt', args: [contract] }),
    client.readContract({ address: provider, abi: paymentAbi, functionName: 'reserves', args: [contract] }),
  ]);
  if (debt || balance + reserves < minimum || balance + reserves === 0n) throw Error(`Callback payer ${contract} needs funding`);
  return { balance, reserves, debt };
}

async function deployMaker({ networks, signer, legacy, config, journal, artifacts }) {
  const wallets = Object.fromEntries(Object.entries(networks).map(([name, network]) => [name, walletFor(network, signer)]));
  const client = (name) => networks[name].public;
  const send = (label, network, request) => journal.submit(label, network, wallets[network], request);

  async function deploy(label, network, name, args, value = 0n) {
    const data = viem.encodeDeployData({ ...artifacts[name], args });
    const receipt = await send(label, network, { data, value });
    if (!receipt.contractAddress) throw Error(`${label} did not deploy a contract`);
    const address = viem.getAddress(receipt.contractAddress);
    await requireCode(client(network), { [label]: address });
    return { address, block: receipt.blockNumber };
  }

  const base = legacy.base;
  const uni = legacy.unichain;
  const desk = await deploy('maker-base-desk', 'base', 'MakerQuoteDesk', [base.demoEth, base.demoUsd]);
  await send('maker-base-faucet', 'base', contractCall(base.demoEth, tokenAbi, 'mint', [desk.address, config.baseFaucet]));
  const reactor = await deploy('maker-lasna-reactor', 'lasna', 'MakerHedgeReactor', [
    BigInt(chainIds.base), desk.address, BigInt(chainIds.unichain), signer.address,
  ], config.reactorFunding);
  const vault = await deploy('maker-unichain-vault', 'unichain', 'MakerHedgeVault', [
    infra.callbackProxy, reactor.address, infra.router, uni.demoEth, uni.demoUsd,
  ], config.vaultFunding);
  await send('maker-unichain-faucet-mint', 'unichain', contractCall(uni.demoUsd, tokenAbi, 'mint', [signer.address, config.vaultFaucet]));
  await send('maker-unichain-faucet-approve', 'unichain', contractCall(uni.demoUsd, tokenAbi, 'approve', [vault.address, config.vaultFaucet]));
  const vaultAbi = artifacts.MakerHedgeVault.abi;
  await send('maker-unichain-faucet-fund', 'unichain', contractCall(vault.address, vaultAbi, 'fundDemoFaucet', [config.vaultFaucet]));

  const reactorAbi = artifacts.MakerHedgeReactor.abi;
  const callback = () => client('lasna').readContract({ address: reactor.address, abi: reactorAbi, functionName: 'callback' });
  if (viem.isAddressEqual(await callback(), viem.zeroAddress)) {
    await send('maker-lasna-set-callback', 'lasna', contractCall(reactor.address, reactorAbi, 'setCallback', [vault.address]));
  }
  if (!viem.isAddressEqual(await callback(), vault.address)) throw Error('The maker reactor callback does not point to the maker vault');

  const fresh = !journal.state.manifest;
  const [deskDemoEth, vaultFaucet, vaultDemoUsd, liquidity, quote, reactorNative, vaultNative] = await Promise.all([
    tokenBalance(client('base'), base.demoEth, desk.address),
    client('unichain').readContract({ address: vault.address, abi: vaultAbi, functionName: 'faucetBalance' }),
    tokenBalance(client('unichain'), uni.demoUsd, vault.address),
    verifyExistingPool(client('unichain'), uni), quoteHedge(client('unichain'), uni),
    verifyPayment(client('lasna'), reactiveSystem, reactor.address, fresh ? config.reactorFunding : 0n),
    verifyPayment(client('unichain'), infra.callbackProxy, vault.address, fresh ? config.vaultFunding : 0n),
  ]);
  if (vaultDemoUsd < vaultFaucet || (fresh && (deskDemoEth < config.baseFaucet || vaultFaucet < config.vaultFaucet))) {
    throw Error('Maker faucet balances do not match the funded deployment');
  }
  const transactions = Object.fromEntries(Object.entries(journal.state.steps)
    .filter(([, step]) => step.status === 'success').map(([name, step]) => [name, step.transactionHash]));
  return {
    base: { ...base, desk: desk.address, startBlock: desk.block, chainId: chainIds.base },
    lasna: { reactor: reactor.address, startBlock: reactor.block, chainId: chainIds.lasna, system: reactiveSystem },
    unichain: { ...uni, vault: vault.address, startBlock: vault.block, chainId: chainIds.unichain, fee, callbackProxy: infra.callbackProxy, router: infra.router },
    fundingAtVerification: { deskDemoEth, vaultDemoUsd, vaultFaucet, liquidity, oneDemoEthQuote: quote, reactorNative, vaultNative },
    transactions,
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: node scripts/deploy-maker.mjs [--check]\nDefault maker journal: .fillhedge-deployment-maker.json\nDefault maker manifest: web/maker-deployments.json');
    return;
  }
  if (args.length > 1 || (args.length && args[0] !== '--check')) throw Error('Usage: node scripts/deploy-maker.mjs [--check]');
  loadEnvironment();
  const config = configuration();
  const signer = signingAccount('FILLHEDGE_PRIVATE_KEY');
  const networks = makeNetworks();
  const paths = {
    legacyPath: envPath('FILLHEDGE_MAKER_LEGACY_DEPLOYMENTS', 'web/deployments.json'),
    legacyStatePath: resolve(root, '.fillhedge-deployment.json'),
    statePath: envPath('FILLHEDGE_MAKER_DEPLOY_STATE', '.fillhedge-deployment-maker.json'),
    outputPath: envPath('FILLHEDGE_MAKER_DEPLOYMENTS_PATH', 'web/maker-deployments.json'),
  };
  assertSeparateMakerFiles(paths);
  const legacy = legacyDeployment(paths.legacyPath);
  const resuming = Object.keys(readJson(paths.statePath, true)?.steps ?? {}).length > 0;
  const report = await preflight(networks, signer, legacy, config, resuming);
  console.log(JSON.stringify(plain(report), null, 2));
  const funded = Object.values(report.networks).every(({ funded: available }) => available);
  if (!funded && (!resuming || args.length)) throw Error('A maker deployment signer needs native funding');
  if (args.length) return;

  const unlock = fileLock(paths.statePath);
  try {
    const artifacts = Object.fromEntries(artifactNames.map((name) => [name, contractArtifact(name)]));
    const settings = {
      chainIds, legacy, infra, config, signer: signer.address,
      bytecode: Object.fromEntries(artifactNames.map((name) => [name, viem.keccak256(artifacts[name].bytecode)])),
    };
    const journal = deploymentJournal(paths.statePath, settings, networks);
    assertMatchingMakerManifest(readJson(paths.outputPath, true), journal.state.manifest);
    await journal.recover();
    const manifest = await deployMaker({ networks, signer, legacy, config, journal, artifacts });
    journal.complete(manifest);
    writeJson(paths.outputPath, manifest);
    console.log(`Verified maker contracts published to ${paths.outputPath}`);
  } finally {
    unlock();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(abort);
