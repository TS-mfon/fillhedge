import { abort, envInteger, envPath, fileLock, loadEnvironment, readJson, writeJson } from './lib/operator.mjs';
import { measureTrial, observerContext, prepareOrigin } from './lib/observe.mjs';
import { summarizeTrials } from './lib/results.mjs';

function scenariosFromEnv() {
  const raw = process.env.FILLHEDGE_BENCHMARK_SCENARIOS ?? '0';
  const values = raw.split(',').map((value) => value.trim());
  if (values.some((value) => value !== '0' && value !== '1')) throw new Error('FILLHEDGE_BENCHMARK_SCENARIOS must be a comma-separated list of 0 and 1');
  return values.map(Number);
}

async function main() {
  loadEnvironment();
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: node scripts/benchmark.mjs (configurable via FILLHEDGE_BENCHMARK_* environment variables)');
    return;
  }
  if (args.length) throw new Error('Usage: node scripts/benchmark.mjs [--help]');
  const trials = envInteger('FILLHEDGE_BENCHMARK_N', 30, 1, 500);
  const scenarios = scenariosFromEnv();
  const output = envPath('FILLHEDGE_BENCHMARK_OUTPUT', 'evidence/benchmark.json');
  const unlock = fileLock(output);
  try {
    if (readJson(output, true) !== undefined) throw new Error(`${output} already exists; use a separate FILLHEDGE_BENCHMARK_OUTPUT for this run`);
    const context = await observerContext();
    const buyerApprovalTransaction = await prepareOrigin(context, trials);
    let capture = {
      mode: 'live_testnet', schemaVersion: 1, startedAt: new Date().toISOString(), finishedAt: null,
      plannedTrials: trials, scenarios, buyer: context.buyer.address, buyerApprovalTransaction,
      deployments: context.deployments, timeoutMs: context.timeoutMs, pollMs: context.pollMs, trials: [],
    };
    writeJson(output, capture);
    for (let index = 1; index <= trials; index++) {
      const scenario = scenarios[(index - 1) % scenarios.length];
      const outcome = await measureTrial(context, index, scenario, (inFlight) => {
        writeJson(output, { ...capture, inFlight });
        console.log(`trial ${index}/${trials} Base ${inFlight.transactionHash}`);
      });
      const rows = [...capture.trials, outcome];
      capture = { ...capture, trials: rows, summary: summarizeTrials(rows) };
      writeJson(output, capture);
      console.log(`trial ${index}/${trials} ${outcome.outcome}`);
    }
    writeJson(output, { ...capture, finishedAt: new Date().toISOString() });
    console.log(JSON.stringify(capture.summary, null, 2));
    console.log(`Live measurements written to ${output}`);
  } finally {
    unlock();
  }
}

main().catch(abort);
