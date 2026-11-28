import type { Hash } from 'viem';
import { proofProgress } from '../../../lib/demo-model';
import { ProofError, readProof } from '../../../lib/server/proof';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const hash = new URL(request.url).searchParams.get('hash');
  if (!hash || !/^0x[0-9a-f]{64}$/i.test(hash)) {
    return Response.json({ error: 'Enter a valid Base Sepolia transaction hash.' }, { status: 400 });
  }

  try {
    const proof = await readProof(hash.toLowerCase() as Hash);
    const cache = proofProgress(proof).complete ? 'public, s-maxage=300' : 'no-store';
    return Response.json(proof, { headers: { 'Cache-Control': cache } });
  } catch (error) {
    if (error instanceof ProofError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: 'A testnet RPC is temporarily unavailable. Retry the receipt lookup.' }, { status: 503 });
  }
}
