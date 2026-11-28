import { chainIds, envPath, infra, readJson, requireCode, viem } from './operator.mjs';

export const fee = 3_000;
export const oneEth = 10n ** 18n;
export const quotePrice = 2_000n * 10n ** 6n;
export const saleProceeds = 2_050n * 10n ** 6n;
export const standardCap = 2_030n * 10n ** 6n;
export const tokenAbi = viem.parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function mint(address to, uint256 amount)',
]);
export const deskAbi = viem.parseAbi([
  'function fillQuote(uint8 scenario) returns (bytes32)',
  'event QuoteFilled(bytes32 indexed fillId, address indexed buyer, uint8 indexed scenario, uint256 amountOut, uint256 saleProceeds, uint256 maxSpend, uint64 deadline)',
]);
export const reactorAbi = viem.parseAbi([
  'event HedgeRequested(bytes32 indexed fillId, bytes32 indexed originTxHash, uint256 amountOut, uint256 maxSpend, uint64 deadline)',
]);
export const vaultAbi = viem.parseAbi([
  'event HedgeResult(bytes32 indexed fillId, bytes32 indexed originTxHash, uint8 outcome, uint256 amountBought, uint256 amountSpent)',
]);
export const factoryAbi = viem.parseAbi([
  'function getPool(address tokenA, address tokenB, uint24 fee) view returns (address pool)',
  'function feeAmountTickSpacing(uint24 fee) view returns (int24)',
]);
export const peripheryAbi = viem.parseAbi(['function factory() view returns (address)']);
export const paymentAbi = viem.parseAbi([
  'function debt(address target) view returns (uint256)',
  'function depositTo(address target) payable',
  'function reserves(address target) view returns (uint256)',
]);
export const poolAbi = viem.parseAbi([
  'function liquidity() view returns (uint128)',
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)',
  'event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
  'event Burn(address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
]);
export const positionAbi = viem.parseAbi([
  'struct MintParams { address token0; address token1; uint24 fee; int24 tickLower; int24 tickUpper; uint256 amount0Desired; uint256 amount1Desired; uint256 amount0Min; uint256 amount1Min; address recipient; uint256 deadline; }',
  'function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96) payable returns (address pool)',
  'function mint(MintParams params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)',
]);
export const quoterAbi = viem.parseAbi([
  'struct ExactOutputQuoteParams { address tokenIn; address tokenOut; uint256 amount; uint24 fee; uint160 sqrtPriceLimitX96; }',
  'struct ExactInputQuoteParams { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }',
  'function quoteExactOutputSingle(ExactOutputQuoteParams params) returns (uint256 amountIn, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
  'function quoteExactInputSingle(ExactInputQuoteParams params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
]);
export const routerAbi = viem.parseAbi([
  'struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }',
  'function exactInputSingle(ExactInputSingleParams params) payable returns (uint256 amountOut)',
]);

export function tokenBalance(client, address, account) {
  return client.readContract({ address, abi: tokenAbi, functionName: 'balanceOf', args: [account] });
}

export function tokenAllowance(client, address, account, spender) {
  return client.readContract({ address, abi: tokenAbi, functionName: 'allowance', args: [account, spender] });
}

export function lookupPool(client, eth, usd) {
  return client.readContract({ address: infra.factory, abi: factoryAbi, functionName: 'getPool', args: [eth, usd, fee] });
}

export async function verifyPeriphery(client) {
  await requireCode(client, infra);
  const checks = ['quoter', 'router', 'positionManager'].map(async (name) => {
    const factory = await client.readContract({ address: infra[name], abi: peripheryAbi, functionName: 'factory' });
    if (!viem.isAddressEqual(factory, infra.factory)) throw new Error(`${name} does not reference the official V3 factory`);
  });
  await Promise.all([...checks, verifyFeeSpacing(client)]);
}

async function verifyFeeSpacing(client) {
  const spacing = await client.readContract({ address: infra.factory, abi: factoryAbi, functionName: 'feeAmountTickSpacing', args: [fee] });
  if (spacing !== 60) throw new Error('V3 factory does not have the expected 0.30% fee tier');
}

export function readDeployments() {
  const path = envPath('FILLHEDGE_BENCHMARK_DEPLOYMENTS', 'web/deployments.json');
  const deployments = readJson(path, true);
  const fields = { base: ['desk', 'demoEth', 'demoUsd'], lasna: ['reactor'], unichain: ['vault', 'demoEth', 'demoUsd', 'pool'] };
  for (const [chain, contracts] of Object.entries(fields)) {
    if (deployments?.[chain]?.chainId != null && deployments[chain].chainId !== chainIds[chain]) {
      throw new Error(`${path} has the wrong chain ID for ${chain}`);
    }
    for (const contract of contracts) {
      const address = deployments?.[chain]?.[contract];
      if (typeof address !== 'string' || !viem.isAddress(address) || address === viem.zeroAddress) {
        throw new Error(`${path} has no valid ${chain}.${contract}; deploy first`);
      }
    }
  }
  return deployments;
}

export async function quoteHedge(client, pair, blockNumber) {
  const { result: [amount] } = await client.simulateContract({
    address: infra.quoter, abi: quoterAbi, functionName: 'quoteExactOutputSingle', blockNumber,
    args: [{ tokenIn: pair.demoUsd, tokenOut: pair.demoEth, amount: oneEth, fee, sqrtPriceLimitX96: 0n }],
  });
  return amount;
}
