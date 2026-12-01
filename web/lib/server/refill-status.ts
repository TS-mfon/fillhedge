import { erc20Abi, type Address } from 'viem';
import { refillReactorAbi, refillVaultAbi, type RefillDeployment, type RefillRegistration, type RefillStatus } from '../refill-model.ts';
import { baseClient, lasnaClient } from './chains.ts';

export async function readRefillPosition(wallet: Address, { token, vault }: RefillDeployment['base'], blockNumber: bigint) {
  const [balance, nativeBalance, reserve, [minimum, target, version, updatedAtBlock, enabled]] = await Promise.all([
    baseClient.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [wallet], blockNumber }),
    baseClient.getBalance({ address: wallet, blockNumber }),
    baseClient.readContract({ address: vault, abi: refillVaultAbi, functionName: 'reserves', args: [wallet], blockNumber }),
    baseClient.readContract({ address: vault, abi: refillVaultAbi, functionName: 'rules', args: [wallet], blockNumber }),
  ]);
  return { balance, nativeBalance, reserve, rule: { minimum, target, version, updatedAtBlock, enabled } };
}

export async function readRefillRegistration(wallet: Address, { reactor }: RefillDeployment['lasna']): Promise<RefillRegistration<bigint>> {
  const [version, fromBlock, enabled] = await lasnaClient.readContract({
    address: reactor, abi: refillReactorAbi, functionName: 'registrations', args: [wallet],
  });
  return { version, fromBlock, enabled };
}

export async function readRefillStatus(wallet: Address, deployment: RefillDeployment): Promise<RefillStatus> {
  const { base: { token, vault }, lasna } = deployment;
  const [blockNumber, registration] = await Promise.all([
    baseClient.getBlockNumber({ cacheTime: 0 }),
    readRefillRegistration(wallet, lasna).catch(() => null),
  ]);
  const [{ balance, nativeBalance, reserve, rule }, allowance, faucetBalance, faucetClaimed] = await Promise.all([
    readRefillPosition(wallet, deployment.base, blockNumber),
    baseClient.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [wallet, vault], blockNumber }),
    baseClient.readContract({ address: vault, abi: refillVaultAbi, functionName: 'faucetBalance', blockNumber }),
    baseClient.readContract({ address: vault, abi: refillVaultAbi, functionName: 'faucetClaimed', args: [wallet], blockNumber }),
  ]);
  return {
    wallet,
    balance: balance.toString(),
    nativeBalance: nativeBalance.toString(),
    reserve: reserve.toString(),
    allowance: allowance.toString(),
    faucetBalance: faucetBalance.toString(),
    faucetClaimed,
    rule: {
      minimum: rule.minimum.toString(), target: rule.target.toString(), version: rule.version.toString(),
      updatedAtBlock: rule.updatedAtBlock.toString(), enabled: rule.enabled,
    },
    registration: registration && {
      version: registration.version.toString(), fromBlock: registration.fromBlock.toString(), enabled: registration.enabled,
    },
  };
}
