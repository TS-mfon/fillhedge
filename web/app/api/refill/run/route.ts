import { getRefillDeployment } from '../../../../lib/refill-model';
import { createRateLimit } from '../../../../lib/server/demo-policy';
import { parseRefillReference, readRefillProof, RefillEvidenceError } from '../../../../lib/server/refill-proof';

export const runtime = 'nodejs';

const allow = createRateLimit(120, 60_000);

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  const { searchParams } = new URL(request.url);
  const ref = parseRefillReference(searchParams.get('hash'), searchParams.get('log'));
  if (!ref) return Response.json({ error: 'Enter a valid Base Sepolia payment hash and, if needed, a payment log index.' }, { status: 400, headers });
  const deployment = getRefillDeployment();
  if (!deployment) return Response.json({ error: 'Wallet Refill is awaiting deployment.' }, { status: 503, headers });
  const client = request.headers.get('x-vercel-forwarded-for')?.slice(0, 64) || 'local';
  if (!allow(client, Date.now())) return Response.json({ error: 'Wait briefly before checking another payment receipt.' }, { status: 429, headers });

  try {
    const proof = await readRefillProof(ref, deployment);
    const cache = proof.result && proof.request ? 'public, s-maxage=60' : 'no-store';
    return Response.json(proof, { headers: { 'Cache-Control': cache } });
  } catch (error) {
    if (error instanceof RefillEvidenceError) return Response.json({ error: error.message }, { status: error.status, headers });
    console.warn('Refill receipt unavailable', error instanceof Error ? error.name : 'UnknownError');
    return Response.json({ error: 'The testnet connection is unavailable. Retry the receipt lookup.' }, { status: 503, headers });
  }
}
