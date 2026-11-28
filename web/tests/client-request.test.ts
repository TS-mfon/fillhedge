import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchJson } from "../lib/client-request.ts";

test("client requests keep the HTTP status and relay cancellation without AbortSignal.any", async () => {
  const original = globalThis.fetch;
  const caller = new AbortController();
  try {
    globalThis.fetch = async () => new Response('{"available":true}', { status: 200 });
    assert.deepEqual(await fetchJson("/api/demo", caller.signal), { ok: true, status: 200, body: { available: true } });

    globalThis.fetch = async (_url, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
    const pending = fetchJson("/api/demo", caller.signal);
    caller.abort();
    await assert.rejects(pending, /aborted/);
    await assert.rejects(fetchJson("/api/demo", new AbortController().signal, 1), /aborted/);
  } finally {
    globalThis.fetch = original;
  }
});
