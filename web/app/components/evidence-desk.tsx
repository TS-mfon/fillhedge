"use client";

import { useEffect, useState } from "react";
import type { Hash } from "viem";
import { fetchJson } from "../../lib/client-request";
import { displayUnits, explorers, quoteScenarios, shortAddress, USD_DECIMALS } from "../../lib/demo-model";
import { parseBenchmark, parseReprice, trialOutcomeLabels, type Benchmark, type EvidenceTrial, type Quantiles, type Reprice } from "../../lib/evidence-model";
import type { ReceiptSharePage } from "../../lib/receipt-presentation";
import { ProofTrail } from "./proof-trail";
import { useReceiptLookup } from "./use-proof";

const benchmarkUrl = "/evidence/benchmark.json";
const repriceUrl = "/evidence/reprice.json";
const measurements = [
  { key: "originToReactive", label: "Base fill → Lasna request" },
  { key: "reactiveToDestination", label: "Lasna request → Unichain result" },
  { key: "originToDestination", label: "Base fill → Unichain result" },
] as const;
const displayDate = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const displayNumber = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });

type ReportState<T> = { status: "loading" | "absent" | "error" } | { status: "ready"; report: T };

function useReport<T>(url: string, parse: (value: unknown) => T | null) {
  const [state, setState] = useState<ReportState<T>>({ status: "loading" });
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchReport() {
      try {
        const { ok, status, body } = await fetchJson(url, controller.signal);
        if (controller.signal.aborted) return;
        if (status === 404) {
          setState({ status: "absent" });
          return;
        }
        if (!ok) throw new Error("Report unavailable.");
        const report = parse(body);
        setState(report ? { status: "ready", report } : { status: "error" });
      } catch {
        if (!controller.signal.aborted) setState({ status: "error" });
      }
    }

    void fetchReport();
    return () => controller.abort();
  }, [url, parse, refresh]);

  return { state, retry: () => { setState({ status: "loading" }); setRefresh((value) => value + 1); } };
}

export function EvidenceLookup({ initialHash, enabled, invalidInitialHash, sharePath }: {
  initialHash: Hash | null;
  enabled: boolean;
  invalidInitialHash: boolean;
  sharePath?: ReceiptSharePage;
}) {
  const { hash, proof, reload, track, error } = useReceiptLookup(initialHash, enabled);
  return <ProofTrail hash={hash} proof={proof} error={error} reload={reload} lookup={track} enabled={enabled} invalidInitialHash={invalidInitialHash} sharePath={sharePath} inlineLookup />;
}

export function EvidenceReports() {
  const benchmark = useReport(benchmarkUrl, parseBenchmark);
  const reprice = useReport(repriceUrl, parseReprice);

  return (
    <div className="fh-evidence-reports">
      <section className="desk-panel fh-report" aria-labelledby="benchmark-title">
        <div className="panel-heading">
          <h2 id="benchmark-title">Latency benchmark</h2>
          <p>Base fill to Unichain result, measured by RPC observation and block timestamps.</p>
        </div>
        {benchmark.state.status === "ready" ? <BenchmarkReport report={benchmark.state.report} /> : (
          <ReportStatus state={benchmark.state.status} retry={benchmark.retry} empty="No testnet benchmark has been published." />
        )}
      </section>
      <section className="desk-panel fh-report" aria-labelledby="reprice-title">
        <div className="panel-heading">
          <h2 id="reprice-title">Pool repricing</h2>
          <p>Compare two identical Base fills around a competing Uniswap v3 swap.</p>
        </div>
        {reprice.state.status === "ready" ? <RepriceReport report={reprice.state.report} /> : (
          <ReportStatus state={reprice.state.status} retry={reprice.retry} empty="No testnet repricing run has been published." />
        )}
      </section>
    </div>
  );
}

function ReportStatus({ state, retry, empty }: { state: "loading" | "absent" | "error"; retry: () => void; empty: string }) {
  return (
    <div className="fh-report-status">
      {state === "loading" ? <p role="status">Checking for a published report…</p> : state === "absent" ? <p>{empty}</p> : (
        <><p role="alert">The published report couldn’t be read.</p><button type="button" className="text-button" onClick={retry}>Retry report</button></>
      )}
    </div>
  );
}

function BenchmarkReport({ report }: { report: Benchmark }) {
  const { finishedAt, planned, trials, observerMs, blockClockSeconds, observerWithinFiveSeconds, blockClockWithinFiveSeconds, pollMs } = report;
  const n = trials.length;
  const timeouts = trials.filter((trial) => trial.outcome === "timeout").length;
  const formatted = (count: number) => `${count}/${n} (${displayNumber.format(100 * count / n)}%)`;

  return (
    <>
      <p className="fh-report-meta">{n} of {planned} trials recorded<span> · {timeouts} timed out</span> {finishedAt ? <span>· <time dateTime={finishedAt}>{displayDate.format(new Date(finishedAt))} UTC</time></span> : <span>· Record in progress</span>}</p>
      <div className="fh-latency" tabIndex={0} role="region" aria-label="Latency percentiles by measurement leg">
        <table className="fh-report-table">
          <thead><tr><th scope="col">Receipt interval</th><th scope="col">RPC p50 / p95</th><th scope="col">Block p50 / p95</th></tr></thead>
          <tbody>
            {measurements.map(({ key, label }) => <tr key={key}><th scope="row">{label}</th><TimingCells values={observerMs[key]} unit="ms" /><TimingCells values={blockClockSeconds[key]} unit="s" /></tr>)}
          </tbody>
        </table>
      </div>
      <dl className="fh-five-second">
        <div><dt>Results within 5s</dt><dd>{formatted(observerWithinFiveSeconds.results)} RPC</dd><dd>{formatted(blockClockWithinFiveSeconds.results)} block</dd></div>
        <div><dt>Hedges executed within 5s</dt><dd>{formatted(observerWithinFiveSeconds.executed)} RPC</dd><dd>{formatted(blockClockWithinFiveSeconds.executed)} block</dd></div>
      </dl>
      <p className="fh-report-method">Percentiles use complete correlated traces. Five-second rates include every recorded trial. Nominal RPC poll interval was {displayNumber.format(pollMs)} ms.</p>
      <details className="fh-report-details">
        <summary>View {n} trial receipts</summary>
        <div className="fh-latency" tabIndex={0} role="region" aria-label="Benchmark trials">
          <table className="fh-report-table">
            <thead><tr><th scope="col">Trial</th><th scope="col">Scenario</th><th scope="col">Outcome</th><th scope="col">Transactions</th></tr></thead>
            <tbody>{trials.map((trial) => <tr key={trial.index}><th scope="row">{trial.index}</th><td>{quoteScenarios[trial.scenario].title}</td><td>{trialOutcomeLabels[trial.outcome]}</td><td><TrialLinks trial={trial} /></td></tr>)}</tbody>
          </table>
        </div>
      </details>
      <a className="fh-report-download" href={benchmarkUrl}>Read benchmark JSON <span aria-hidden="true">↗</span></a>
    </>
  );
}

function TimingCells({ values, unit }: { values: Quantiles; unit: "ms" | "s" }) {
  const { p50, p95, count, negativeCount } = values;
  return (
    <td>
      {p50 !== null && p95 !== null ? `${displayNumber.format(p50)} / ${displayNumber.format(p95)} ${unit}` : "No measurements"}
      <small>{count} traces{negativeCount ? ` · ${negativeCount} negative` : ""}</small>
    </td>
  );
}

function RepriceReport({ report }: { report: Reprice }) {
  const { finishedAt, cap, before, after, competingHash, fast, repriced, passed } = report;
  return (
    <>
      <p className="fh-report-meta">{passed === true ? "Observed cap crossing" : passed === false ? "Repricing criteria unmet" : "Capture incomplete"}{finishedAt ? <span> · <time dateTime={finishedAt}>{displayDate.format(new Date(finishedAt))} UTC</time></span> : null}</p>
      <dl className="fh-reprice-quotes">
        <div><dt>Before swap</dt><dd>{before ? displayUnits(before, USD_DECIMALS) : "—"}</dd></div>
        <div><dt>Spend cap</dt><dd>{displayUnits(cap, USD_DECIMALS)}</dd></div>
        <div><dt>After swap</dt><dd>{after ? displayUnits(after, USD_DECIMALS) : "—"}</dd></div>
      </dl>
      <p className="fh-report-method">DemoUSD required to buy exactly 1 DemoETH.</p>
      {fast ? <div className="fh-reprice-leg"><p>First fill · {trialOutcomeLabels[fast.outcome]}</p><TrialLinks trial={fast} /></div> : null}
      {competingHash ? (
        <div className="fh-reprice-leg"><p>Competing Uniswap v3 swap</p><a href={`${explorers.unichain}/tx/${competingHash}`} target="_blank" rel="noreferrer" title={competingHash}>{shortAddress(competingHash)} <span aria-hidden="true">↗</span></a></div>
      ) : null}
      {repriced ? <div className="fh-reprice-leg"><p>Repriced fill · {trialOutcomeLabels[repriced.outcome]}</p><TrialLinks trial={repriced} /></div> : null}
      <a className="fh-report-download" href={repriceUrl}>Read repricing JSON <span aria-hidden="true">↗</span></a>
    </>
  );
}

function TrialLinks({ trial }: { trial: EvidenceTrial }) {
  const links = [
    { hash: trial.hash, label: "Base", explorer: explorers.base },
    { hash: trial.lasnaHash, label: "Lasna", explorer: explorers.lasna },
    { hash: trial.callbackHash, label: "Unichain", explorer: explorers.unichain },
  ].filter(({ hash }) => hash !== null);

  return links.length ? <span className="fh-trial-links">{links.map(({ hash, label, explorer }) => (
    <a key={label} href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer" title={hash ?? undefined} aria-label={`${label} transaction for trial ${trial.index}`}>{label} <span aria-hidden="true">↗</span></a>
  ))}</span> : <>—</>;
}
