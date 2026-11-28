import { createWalletClient, encodeFunctionData, keccak256, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { baseClient, baseTransport, deployment } from '../../../lib/server/chains';
import { createRateLimit, readScenarioBody, sponsorNonce } from '../../../lib/server/demo-policy';

export const runtime = 'nodejs';

const fillAbi = parseAbi(['function fillQuote(uint8 scenario) returns (bytes32 fillId)']);
const allow = createRateLimit(2, 15_000);
let sending = false;

function sponsorConfig() {
  const key = process.env.FILLHEDGE_SPONSOR_PRIVATE_KEY;
  const raw = process.env.FILLHEDGE_SPONSOR_MAX_NONCE;
  if (!deployment || !key || !/^0x[0-9a-f]{64}$/i.test(key) || !raw || !/^[1-9]\d*$/.test(raw)) return null;
  const ceiling = Number(raw);
  if (!Number.isSafeInteger(ceiling)) return null;
  return { address: deployment.base.desk, key: key as `0x${string}`, ceiling };
}

function json(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function GET() {
  return json({ available: sponsorConfig() !== null });
}

export async function POST(request: Request) {
  const config = sponsorConfig();
  if (!config) return json({ error: 'Sponsored runs are unavailable. Connect a Base Sepolia wallet when the desk is live.' }, 503);

  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Request origin is invalid.' }, 403);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return json({ error: 'Use a JSON request with a demo scenario.' }, 415);
  }

  const scenario = await readScenarioBody(request.body);
  if (scenario === null) return json({ error: 'Choose a supported demo scenario.' }, 400);
  if (sending) return json({ error: 'A sponsored fill is being sent. Try again shortly.' }, 409);

  const key = request.headers.get('x-vercel-forwarded-for')?.slice(0, 64) || 'local-demo';
  if (!allow(key, Date.now())) return json({ error: 'Wait 15 seconds before starting another sponsored run.' }, 429);

  sending = true;
  try {
    const account = privateKeyToAccount(config.key);
    const [chainId, latest, pending] = await Promise.all([
      baseClient.getChainId(),
      baseClient.getTransactionCount({ address: account.address, blockTag: 'latest' }),
      baseClient.getTransactionCount({ address: account.address, blockTag: 'pending' }),
    ]);
    if (chainId !== baseSepolia.id) return json({ error: 'The sponsor RPC is on the wrong network.' }, 503);

    const next = sponsorNonce(latest, pending, config.ceiling);
    if (next.error === 'exhausted') return json({ error: 'The shared sponsor budget is used up. Try with your wallet.' }, 429);
    if (next.error === 'pending') return json({ error: 'A sponsored fill is still pending. Try again shortly.' }, 409);

    await baseClient.simulateContract({ address: config.address, abi: fillAbi, functionName: 'fillQuote', args: [scenario], account });
    const wallet = createWalletClient({ chain: baseSepolia, transport: baseTransport, account });
    const prepared = await wallet.prepareTransactionRequest({
      to: config.address,
      data: encodeFunctionData({ abi: fillAbi, functionName: 'fillQuote', args: [scenario] }),
      nonce: next.nonce,
      gas: 200_000n,
    });
    const serializedTransaction = await wallet.signTransaction(prepared);
    const hash = keccak256(serializedTransaction);
    try {
      await baseClient.sendRawTransaction({ serializedTransaction });
    } catch (error) {
      console.warn('Sponsor broadcast acknowledgement unavailable', error instanceof Error ? error.name : 'UnknownError');
    }

    // Resolve concurrent sends against the receipt for this exact signed fill.
    const receipt = await baseClient.waitForTransactionReceipt({
      hash, checkReplacement: false, pollingInterval: 500, timeout: 6_000,
    }).catch(() => null);
    if (receipt?.status === 'reverted') return json({ error: 'The sponsored Base transaction reverted.' }, 422);
    if (receipt) return json({ hash });

    const minedNonce = await baseClient.getTransactionCount({ address: account.address }).catch(() => null);
    if (minedNonce !== null && minedNonce > next.nonce) {
      const mined = await baseClient.getTransactionReceipt({ hash }).catch(() => null);
      if (mined?.status === 'success') return json({ hash });
      if (mined?.status === 'reverted') return json({ error: 'The sponsored Base transaction reverted.' }, 422);
      return json({ error: 'A different sponsored fill claimed this slot. Try again.' }, 409);
    }
    return json({ hash }, 202);
  } catch (error) {
    console.warn('Sponsored fill unavailable', error instanceof Error ? error.name : 'UnknownError');
    return json({ error: 'The sponsor could not submit this fill. Retry shortly or use your own wallet.' }, 503);
  } finally {
    sending = false;
  }
}
