export async function fetchJson(url: string, signal: AbortSignal, timeoutMs = 10_000) {
  const request = new AbortController();
  const abort = () => request.abort();
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);

  try {
    const response = await fetch(url, { cache: "no-store", signal: request.signal });
    const body: unknown = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, body };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}
