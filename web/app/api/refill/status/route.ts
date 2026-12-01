import { getRefillDeployment, readRefillAddress } from '../../../../lib/refill-model';
import { createRateLimit } from '../../../../lib/server/demo-policy';
import { readRefillStatus } from '../../../../lib/server/refill-status';

export const runtime = 'nodejs';

const allow = createRateLimit(120, 60_000);

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  const wallet = readRefillAddress(new URL(request.url).searchParams.get('wallet'));
  if (!wallet) return Response.json({ error: 'Enter a valid wallet address.' }, { status: 400, headers });
  const deployment = getRefillDeployment();
  if (!deployment) return Response.json({ error: 'Wallet Refill is awaiting deployment.' }, { status: 503, headers });
  const client = request.headers.get('x-vercel-forwarded-for')?.slice(0, 64) || 'local';
  if (!allow(client, Date.now())) return Response.json({ error: 'Wait briefly before trying another balance refresh.' }, { status: 429, headers });

  try {
    return Response.json(await readRefillStatus(wallet, deployment), { headers });
  } catch (error) {
    console.warn('Refill wallet status unavailable', error instanceof Error ? error.name : 'UnknownError');
    return Response.json({ error: 'The testnet connection is unavailable. Try refreshing your balances.' }, { status: 503, headers });
  }
}
