import { useEffect, useState } from "react";
import type { Hash } from "viem";
import { fetchJson } from "../../lib/client-request";
import { parseProof, type RunProof } from "../../lib/demo-model";

type ProofStatus = { hash: Hash; proof: RunProof | null; error: string | null };

export function responseError(body: unknown, fallback: string): string {
  return body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : fallback;
}

export function useProof(hash: Hash | null, enabled: boolean) {
  const [status, setStatus] = useState<ProofStatus | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!hash || !enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function fetchProof(transaction: Hash) {
      let done = false;
      try {
        const { ok, status, body } = await fetchJson(`/api/run?hash=${transaction}`, controller.signal, 15_000);
        if (!ok) {
          done = [400, 404, 422].includes(status);
          throw new Error(responseError(body, "The proof service is temporarily unavailable."));
        }
        const proof = parseProof(body, transaction);
        if (controller.signal.aborted) return;
        setStatus({ hash: transaction, proof, error: null });
        done = Boolean(proof.origin && proof.reactive && proof.callback);
      } catch (error) {
        if (controller.signal.aborted) return;
        const message = error instanceof Error && error.name === "Error" ? error.message : "Couldn’t read the receipts. Try refreshing.";
        setStatus((previous) => ({ hash: transaction, proof: previous?.hash === transaction ? previous.proof : null, error: message }));
      }
      if (!done) timer = setTimeout(() => void fetchProof(transaction), 5_000);
    }

    void fetchProof(hash);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [enabled, hash, refresh]);

  const current = status?.hash === hash ? status : null;
  return { proof: current?.proof ?? null, error: current?.error ?? null, reload: () => setRefresh((value) => value + 1) };
}

export function useReceiptLookup(initialHash: Hash | null, enabled: boolean) {
  const [hash, setHash] = useState(initialHash);
  const { proof, error, reload } = useProof(hash, enabled);

  function track(transaction: Hash) {
    if (transaction === hash) reload();
    setHash(transaction);
    const url = new URL(window.location.href);
    url.searchParams.set("tx", transaction);
    window.history.replaceState(window.history.state, "", url);
  }

  return { hash, proof, error, reload, track };
}
