import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  abort, chainIds, contractArtifact, contractCall, envAmount, envInteger, fileLock, plain, reactiveSystem, readJson,
  requireCode, root, signingAccount, verifyNetworks, viem, walletFor, writeJson,
} from './lib/operator.mjs';
import { paymentAbi, tokenAllowance, tokenBalance } from './lib/protocol.mjs';
import {
  demo, loadRefillEnvironment, makeRefillNetworks, prepareRefillWallets, refillAccounts, refillProxy, refillTokenAbi,
  sponsorBudget, waitForRegistration,
} from './lib/refill.mjs';
import { deploymentJournal } from './lib/transactions.mjs';

const statePath = resolve(root, '.fillhedge-deployment-refill.json');
const manifestPath = resolve(root, 'web/refill-deployments.json');
const assetPath = resolve(root, 'web/deployments.json');

function configuration() {
  const settings = {
    sponsorRuns: envInteger('FILLHEDGE_REFILL_SPONSOR_RUNS', 30, 1, 100),
    sponsorGas: envAmount('FILLHEDGE_REFILL_SPONSOR_ETH', '0.0005', 18),
    visitorGas: envAmount('FILLHEDGE_REFILL_VISITOR_ETH', '0.00015', 18),
    callbackFunding: envAmount('FILLHEDGE_REFILL_CALLBACK_ETH', '0.001', 18),
    reactorFunding: envAmount('FILLHEDGE_REFILL_REACTOR_LREACT', '0.75', 18),
    faucetFunding: envAmount('FILLHEDGE_REFILL_FAUCET_DEMO_USD', '12500', 6),
  };
  if (Object.values(settings).some((value) => !value) || settings.faucetFunding < demo.claim) {
    throw Error('Fund both callback providers, both test wallets, and at least one DemoUSD claim');
  }
  return settings;
}

function deploymentAccounts() {
  const accounts = {
    deployer: signingAccount('FILLHEDGE_PRIVATE_KEY'),
    sponsor: signingAccount(refillAccounts.sponsor),
    visitor: signingAccount(refillAccounts.visitor),
  };
  const legacy = signingAccount('FILLHEDGE_SPONSOR_PRIVATE_KEY', true);
  const addresses = [...Object.values(accounts), ...(legacy ? [legacy] : [])].map(({ address }) => address);
  if (new Set(addresses).size !== addresses.length) throw Error('Use separate accounts for the deployer, sponsors, and visitor');
  return accounts;
}

async function preflight({ networks, accounts, token, settings, resuming }) {
  await verifyNetworks(networks);
  const { public: base } = networks.base;
  const { public: lasna } = networks.lasna;
  await Promise.all([requireCode(base, { token, callbackProxy: refillProxy }), requireCode(lasna, { reactiveSystem })]);
  const address = accounts.deployer.address;
  const [issuer, decimals, baseBalance, lasnaBalance, baseGas, lasnaGas] = await Promise.all([
    base.readContract({ address: token, abi: refillTokenAbi, functionName: 'issuer' }),
    base.readContract({ address: token, abi: refillTokenAbi, functionName: 'decimals' }),
    base.getBalance({ address }), lasna.getBalance({ address }), base.getGasPrice(), lasna.getGasPrice(),
  ]);
  if (decimals !== 6 || !viem.isAddressEqual(issuer, address)) throw Error('The deployer must own the six-decimal Base DemoUSD token');
  const baseMinimum = resuming ? 0n : settings.sponsorGas + settings.visitorGas + settings.callbackFunding + baseGas * 3_000_000n;
  const lasnaMinimum = resuming ? 0n : settings.reactorFunding + lasnaGas * 2_000_000n;
  const report = {
    token, proxy: refillProxy, system: reactiveSystem, accounts: Object.fromEntries(Object.entries(accounts).map(([role, user]) => [role, user.address])),
    signingFunds: { base: { balance: baseBalance, minimum: baseMinimum }, lasna: { balance: lasnaBalance, minimum: lasnaMinimum } },
    settings,
  };
  console.log(JSON.stringify(plain(report), null, 2));
  if (baseBalance < baseMinimum || lasnaBalance < lasnaMinimum) throw Error(`Add testnet funding to ${address} to continue`);
}

async function callbackCredit(client, provider, contract) {
  const [balance, reserve, debt] = await Promise.all([
    client.getBalance({ address: contract }),
    client.readContract({ address: provider, abi: paymentAbi, functionName: 'reserves', args: [contract] }),
    client.readContract({ address: provider, abi: paymentAbi, functionName: 'debt', args: [contract] }),
  ]);
  if (debt !== 0n || balance + reserve === 0n) throw Error(`Callback payer ${contract} needs funding at ${provider}`);
  return { balance, reserve, debt };
}

async function deployContracts({ networks, accounts, token, settings, journal, artifacts }) {
  const owner = accounts.deployer.address;
  const client = (chain) => networks[chain].public;
  const wallets = {
    base: walletFor(networks.base, accounts.deployer),
    lasna: walletFor(networks.lasna, accounts.deployer),
  };
  const send = (label, chain, request) => journal.submit(label, chain, wallets[chain], request);

  async function deploy(label, chain, artifact, args) {
    const data = viem.encodeDeployData({ ...artifact, args });
    const step = await send(label, chain, { data });
    if (!step.contractAddress) throw Error(`${label} did not deploy a contract`);
    const address = viem.getAddress(step.contractAddress);
    await requireCode(client(chain), { [label]: address });
    return { address, startBlock: step.blockNumber };
  }

  const { vault: vaultArtifact, reactor: reactorArtifact } = artifacts;
  const vault = await deploy('base-refill-vault', 'base', vaultArtifact, [refillProxy, token, owner]);
  const reactor = await deploy('lasna-refill-reactor', 'lasna', reactorArtifact, [BigInt(chainIds.base), token, vault.address]);
  const vaultCall = (functionName, args) => contractCall(vault.address, vaultArtifact.abi, functionName, args);
  const vaultRead = (functionName, args) => client('base').readContract({ address: vault.address, abi: vaultArtifact.abi, functionName, args });
  const reactorRead = (functionName) => client('lasna').readContract({ address: reactor.address, abi: reactorArtifact.abi, functionName });
  await send('base-bind-refill-reactor', 'base', vaultCall('setReactor', [reactor.address]));
  const [boundReactor, vaultToken, watchedChain, watchedToken, watchedVault] = await Promise.all([
    vaultRead('reactor'), vaultRead('token'), reactorRead('baseChainId'), reactorRead('token'), reactorRead('vault'),
  ]);
  if (!viem.isAddressEqual(boundReactor, reactor.address) || !viem.isAddressEqual(vaultToken, token) ||
      watchedChain !== BigInt(chainIds.base) || !viem.isAddressEqual(watchedToken, token) || !viem.isAddressEqual(watchedVault, vault.address)) {
    throw Error('Wallet Refill contract wiring does not match this deployment');
  }
  await send('base-fund-callback', 'base', { ...contractCall(refillProxy, paymentAbi, 'depositTo', [vault.address]), value: settings.callbackFunding });
  await send('lasna-fund-reactor', 'lasna', { ...contractCall(reactiveSystem, paymentAbi, 'depositTo', [reactor.address]), value: settings.reactorFunding });
  return { vault, reactor, vaultCall, vaultRead, reactorAbi: reactorArtifact.abi };
}

async function provisionWallets({ networks, accounts, token, settings, journal, contracts }) {
  const { vault, reactor, vaultCall, vaultRead, reactorAbi } = contracts;
  const { public: base } = networks.base;
  const ownerWallet = walletFor(networks.base, accounts.deployer);
  const sponsorWallet = walletFor(networks.base, accounts.sponsor);
  const sponsor = accounts.sponsor.address;
  const visitor = accounts.visitor.address;
  const owner = accounts.deployer.address;
  const submit = (label, request, wallet = ownerWallet) => journal.submit(label, 'base', wallet, request);
  const tokenCall = (name, args) => contractCall(token, refillTokenAbi, name, args);
  const { reserve } = sponsorBudget(0, settings.sponsorRuns);

  await submit('base-mint-refill-faucet', tokenCall('mint', [owner, settings.faucetFunding]));
  await submit('base-approve-refill-faucet', tokenCall('approve', [vault.address, settings.faucetFunding]));
  await submit('base-fund-refill-faucet', vaultCall('fundFaucet', [settings.faucetFunding]));
  await submit('base-fund-refill-sponsor-gas', { to: sponsor, value: settings.sponsorGas });
  await submit('base-fund-refill-visitor-gas', { to: visitor, value: settings.visitorGas });
  await submit('base-mint-refill-sponsor', tokenCall('mint', [sponsor, demo.target + reserve]));
  await submit('base-approve-refill-reserve', tokenCall('approve', [vault.address, reserve]), sponsorWallet);
  await submit('base-deposit-refill-reserve', vaultCall('deposit', [reserve]), sponsorWallet);
  const configured = await submit('base-configure-refill-sponsor', vaultCall('configure', [demo.minimum, demo.target, true]), sponsorWallet);
  const [minimum, target, version, updatedAtBlock, enabled] = await vaultRead('rules', [sponsor]);
  if (!enabled || minimum !== demo.minimum || target !== demo.target || updatedAtBlock !== BigInt(configured.blockNumber)) {
    throw Error('Sponsored demo rule differs from the expected 25 to 100 rule');
  }
  await waitForRegistration(networks.lasna.public, reactor.address, reactorAbi, sponsor, version, updatedAtBlock, 180_000);
  const [walletBalance, reserveBalance, faucetBalance, walletToVaultAllowance, baseCredit, lasnaCredit] = await Promise.all([
    tokenBalance(base, token, sponsor), vaultRead('reserves', [sponsor]), vaultRead('faucetBalance'),
    tokenAllowance(base, token, sponsor, vault.address), callbackCredit(base, refillProxy, vault.address),
    callbackCredit(networks.lasna.public, reactiveSystem, reactor.address),
  ]);
  if (!journal.state.manifest && (walletBalance !== demo.target || reserveBalance !== reserve || faucetBalance < settings.faucetFunding || walletToVaultAllowance !== 0n)) {
    throw Error('Wallet Refill sponsor and faucet balances do not match the initial deposit');
  }
  return {
    demo: { wallet: sponsor, recipient: owner, maxNonce: sponsorBudget(configured.nonce, settings.sponsorRuns).maxNonce },
    fundingAtVerification: { walletBalance, reserveBalance, faucetBalance, baseCredit, lasnaCredit },
  };
}

export async function runRefillDeployment({ check = false, networks = makeRefillNetworks() } = {}) {
  const settings = configuration();
  const accounts = deploymentAccounts();
  const oldBase = readJson(assetPath).base;
  const token = oldBase?.demoUsd;
  if (oldBase?.chainId !== chainIds.base || !viem.isAddress(token ?? '') || viem.isAddressEqual(token, viem.zeroAddress)) {
    throw Error(`${assetPath} does not identify the existing Base Sepolia DemoUSD token`);
  }
  const context = { networks, accounts, token, settings };
  await preflight({ ...context, resuming: Object.keys(readJson(statePath, true)?.steps ?? {}).length > 0 });
  if (check) return;

  const unlock = fileLock(statePath);
  try {
    const artifacts = { vault: contractArtifact('WalletRefillVault'), reactor: contractArtifact('WalletRefillReactor') };
    const journal = deploymentJournal(statePath, {
      token, callbackProxy: refillProxy, chainIds: { base: chainIds.base, lasna: chainIds.lasna }, settings,
      addresses: Object.fromEntries(Object.entries(accounts).map(([role, user]) => [role, user.address])),
      bytecode: Object.fromEntries(Object.entries(artifacts).map(([role, artifact]) => [role, viem.keccak256(artifact.bytecode)])),
    }, networks);
    const existing = readJson(manifestPath, true);
    if (existing && existing.base?.vault !== journal.state.manifest?.base.vault) {
      throw Error(`${manifestPath} belongs to a different Wallet Refill deployment journal`);
    }
    await journal.recover();
    const contracts = await deployContracts({ ...context, journal, artifacts });
    const { vault, reactor } = contracts;
    const provision = await provisionWallets({ ...context, journal, contracts });
    const manifest = journal.state.manifest ?? {
      base: { chainId: chainIds.base, token, vault: vault.address, startBlock: vault.startBlock, callbackProxy: refillProxy },
      lasna: { chainId: chainIds.lasna, reactor: reactor.address, startBlock: reactor.startBlock, system: reactiveSystem },
      ...provision,
      transactions: Object.fromEntries(Object.entries(journal.state.steps).map(([label, step]) => [label, step.transactionHash])),
    };
    journal.complete(manifest);
    writeJson(manifestPath, manifest);
    console.log(`Verified Wallet Refill contracts and funded sponsor in ${manifestPath}`);
    return manifest;
  } finally {
    unlock();
  }
}

async function main() {
  const [option, ...rest] = process.argv.slice(2);
  const usage = 'Usage: node scripts/deploy-refill.mjs [--prepare-wallets|--check]';
  if (option === '--help' && rest.length === 0) return console.log(usage);
  if (rest.length || (option && !['--prepare-wallets', '--check'].includes(option))) throw Error(usage);
  loadRefillEnvironment();
  if (option === '--prepare-wallets') return console.log(JSON.stringify(prepareRefillWallets(), null, 2));
  return runRefillDeployment({ check: option === '--check' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(abort);
