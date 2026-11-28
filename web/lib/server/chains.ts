import { createPublicClient, defineChain, http, isAddress, type Address } from 'viem';
import { baseSepolia, unichainSepolia } from 'viem/chains';
import deploymentJson from '../../deployments.json' with { type: 'json' };

const lasna = defineChain({
  id: 5_318_007,
  name: 'Reactive Lasna',
  nativeCurrency: { name: 'Lasna REACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: ['https://lasna-rpc.rnk.dev/'] } },
});

export const baseTransport = http(process.env.BASE_RPC_URL || baseSepolia.rpcUrls.default.http[0], { timeout: 7_000, retryCount: 1 });
export const baseClient = createPublicClient({ chain: baseSepolia, transport: baseTransport });

export const lasnaClient = createPublicClient({
  chain: lasna,
  transport: http(process.env.LASNA_RPC_URL || lasna.rpcUrls.default.http[0], { timeout: 7_000, retryCount: 1 }),
});

export const unichainClient = createPublicClient({
  chain: unichainSepolia,
  transport: http(process.env.UNICHAIN_RPC_URL || unichainSepolia.rpcUrls.default.http[0], { timeout: 7_000, retryCount: 1 }),
});

type Deployment = {
  base: { desk: Address; startBlock: string };
  lasna: { reactor: Address; startBlock: string };
  unichain: { vault: Address; startBlock: string };
};

function publishedDeployment(value: unknown): Deployment | null {
  const data = value as Partial<Deployment> | null;
  if (!data?.base || !data.lasna || !data.unichain) return null;
  const { base, lasna, unichain } = data;
  const contracts = [base.desk, lasna.reactor, unichain.vault];
  if (!contracts.every((address) => typeof address === 'string' && isAddress(address))) return null;
  if (![base, lasna, unichain].every((chain) => /^\d+$/.test(chain.startBlock))) return null;
  return { base, lasna, unichain };
}

export const deployment = publishedDeployment(deploymentJson);
