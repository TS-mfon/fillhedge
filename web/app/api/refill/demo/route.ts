import { getRefillDeployment, type RefillDemoAvailability } from '../../../../lib/refill-model';
import { createRateLimit } from '../../../../lib/server/demo-policy';
import { getRefillSponsor, readRefillDemo, sendRefillDemo } from '../../../../lib/server/refill-sponsor';

export const runtime = 'nodejs';

const allow = createRateLimit(2, 15_000);
const allowStatus = createRateLimit(120, 60_000);
const headers = { 'Cache-Control': 'no-store' };
const offline = 'The live demo is unavailable. You can view a previous payment or use your wallet.';
let sending = false;

function availability(status: RefillDemoAvailability) {
  return Response.json(status, { headers });
}

function errorResponse(error: string, status: number) {
  return Response.json({ error }, { status, headers });
}

export async function GET(request: Request) {
  const deployment = getRefillDeployment();
  const account = deployment && getRefillSponsor(deployment);
  if (!deployment || !account) return availability({ available: false, reason: offline });
  if (sending) return availability({ available: false, reason: 'A demo payment is already in progress.' });
  const client = request.headers.get('x-vercel-forwarded-for')?.slice(0, 64) || 'local-refill-demo';
  if (!allowStatus(client, Date.now())) return availability({ available: false, reason: 'Wait briefly before checking the live demo again.' });

  try {
    const { readiness } = await readRefillDemo(deployment, account);
    return availability(readiness.available ? { available: true } : { available: false, reason: readiness.reason });
  } catch (error) {
    console.warn('Refill demo status unavailable', error instanceof Error ? error.name : 'UnknownError');
    return availability({ available: false, reason: 'The testnet connection is unavailable. Check again shortly.' });
  }
}

export async function POST(request: Request) {
  const deployment = getRefillDeployment();
  const account = deployment && getRefillSponsor(deployment);
  if (!deployment || !account) return errorResponse(offline, 503);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return errorResponse('Request origin is invalid.', 403);
  if (Number(request.headers.get('content-length')) > 0 || request.headers.has('transfer-encoding')) {
    return errorResponse('The demo payment uses a preset amount and recipient.', 400);
  }
  if (sending) return errorResponse('A demo payment is already in progress.', 409);

  const client = request.headers.get('x-vercel-forwarded-for')?.slice(0, 64) || 'local-refill-demo';
  if (!allow(client, Date.now())) return errorResponse('Wait briefly before trying another demo payment.', 429);

  sending = true;
  try {
    const result = await sendRefillDemo(deployment, account);
    return 'hash' in result ? Response.json(result, { status: 202, headers }) : errorResponse(result.reason, result.status);
  } catch (error) {
    console.warn('Refill demo unavailable', error instanceof Error ? error.name : 'UnknownError');
    return errorResponse('The demo could not send a payment. Try again shortly or use your wallet.', 503);
  } finally {
    sending = false;
  }
}
