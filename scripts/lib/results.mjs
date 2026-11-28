const destinationOutcomes = [null, 'executed', 'expired', 'insufficient_reserve', 'swap_rejected'];
const outcomeNames = [...destinationOutcomes.slice(1), 'timeout', 'rpc_error', 'inconsistent_evidence', 'submission_failed', 'origin_reverted', 'missing_origin_event'];
const chains = ['base', 'lasna', 'unichain'];
const timings = {
  originToReactive: ['base', 'lasna'],
  reactiveToDestination: ['lasna', 'unichain'],
  originToDestination: ['base', 'unichain'],
};

export function classifyTrial(trial) {
  if (!trial.transactionHash && !trial.base) return 'submission_failed';
  if (trial.base?.status === 'reverted') return 'origin_reverted';
  if (trial.base?.status === 'missing_event') return 'missing_origin_event';
  if (chains.some((chain) => trial[chain]?.status === 'rpc_error')) return 'rpc_error';
  if (chains.some((chain) => trial[chain]?.status !== 'observed')) return 'timeout';

  const { event: fill } = trial.base;
  const { event: request } = trial.lasna;
  const { event: result } = trial.unichain;
  const outcome = destinationOutcomes[result.outcome];
  if (request.fillId !== fill.fillId || result.fillId !== fill.fillId || !outcome) return 'inconsistent_evidence';
  if (['amountOut', 'maxSpend', 'deadline'].some((field) => request[field] !== fill[field])) return 'inconsistent_evidence';
  if (outcome === 'executed') {
    if (result.amountBought !== fill.amountOut || BigInt(result.amountSpent) > BigInt(fill.maxSpend)) return 'inconsistent_evidence';
  } else if (BigInt(result.amountBought) !== 0n || BigInt(result.amountSpent) !== 0n) {
    return 'inconsistent_evidence';
  }
  return outcome;
}

function elapsed(trial, from, to, clock) {
  const start = trial[from]?.[clock];
  const end = trial[to]?.[clock];
  if (start == null || end == null) return null;
  return Number(end) - Number(start);
}

function quantiles(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const nearestRank = (p) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return { count: sorted.length, p50: nearestRank(0.5), p95: nearestRank(0.95), negativeCount: sorted.filter((value) => value < 0).length };
}

function byLeg(trials, clock) {
  return Object.fromEntries(Object.entries(timings).map(([name, [from, to]]) => [
    name, quantiles(trials.map((entry) => elapsed(entry, from, to, clock))),
  ]));
}

function within(trials, field, limit) {
  const arrived = trials.filter((trial) => {
    if (!destinationOutcomes.includes(trial.outcome)) return false;
    const duration = elapsed(trial, 'base', 'unichain', field);
    return Number.isFinite(duration) && duration >= 0 && duration <= limit;
  });
  const executed = arrived.filter((trial) => trial.outcome === 'executed').length;
  const percentage = (count) => trials.length ? Math.round(10_000 * count / trials.length) / 100 : null;
  return { results: arrived.length, executed, trials: trials.length, resultsPercentage: percentage(arrived.length), executedPercentage: percentage(executed) };
}

export function summarizeTrials(trials) {
  const outcomes = Object.fromEntries(outcomeNames.map((outcome) => [
    outcome, trials.filter((trial) => trial.outcome === outcome).length,
  ]));
  const correlated = trials.filter((trial) => destinationOutcomes.includes(trial.outcome));
  return {
    outcomes,
    timeoutsByChain: Object.fromEntries(chains.map((chain) => [chain, trials.filter((trial) => trial[chain]?.status === 'timeout').length])),
    observerMs: {
      ...byLeg(correlated, 'observedAfterSubmitMs'),
      submitToDestination: quantiles(correlated.map((trial) => trial.unichain.observedAfterSubmitMs)),
    },
    blockClockSeconds: byLeg(correlated, 'blockTimestamp'),
    observerWithinFiveSeconds: within(trials, 'observedAfterSubmitMs', 5_000),
    blockClockWithinFiveSeconds: within(trials, 'blockTimestamp', 5),
  };
}
