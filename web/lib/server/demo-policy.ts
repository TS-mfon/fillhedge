export function parseScenario(body: unknown): 0 | 1 | null {
  if (typeof body !== 'object' || body === null || Object.keys(body).length !== 1) {
    return null;
  }

  const scenario = 'scenario' in body ? body.scenario : null;
  return scenario === 0 || scenario === 1 ? scenario : null;
}

export async function readScenarioBody(body: ReadableStream<Uint8Array> | null) {
  if (!body) return null;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let raw = '';
  let length = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return parseScenario(JSON.parse(raw + decoder.decode()));
      length += chunk.value.byteLength;
      if (length > 64) {
        await reader.cancel();
        return null;
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function sponsorNonce(latest: number, pending: number, ceiling: number) {
  if (latest !== pending) return { error: 'pending' } as const;
  if (pending >= ceiling) return { error: 'exhausted' } as const;
  return { nonce: pending } as const;
}

export function createRateLimit(allowance: number, windowMs: number) {
  const requests = new Map<string, { remaining: number; expiresAt: number }>();

  return (key: string, now: number) => {
    for (const [client, entry] of requests) {
      if (entry.expiresAt <= now) requests.delete(client);
    }

    const previous = requests.get(key);
    if (previous?.remaining === 0) return false;
    if (!previous && requests.size >= 1024) return false;

    requests.set(key, {
      remaining: (previous?.remaining ?? allowance) - 1,
      expiresAt: previous?.expiresAt ?? now + windowMs,
    });
    return true;
  };
}
