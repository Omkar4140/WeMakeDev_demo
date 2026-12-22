import { loadState, saveState, logMessage } from './state.js';
import { runScout } from './scout.js';
import { runFixer } from './fixer.js';
import { runGatekeeper } from './gatekeeper.js';
import { runReporter } from './reporter.js';

async function main() {
  const args = process.argv.slice(2);
  const isNightly = args.includes('--nightly');
  logMessage(`Omega night shift orchestrator started (nightly: ${isNightly})`);

  let state = loadState();

  try {
    // Step 1: Scout
    state = await runScout(state);

    // Step 2: Fixer
    state = await runFixer(state);

    // Step 3: Gatekeeper
    state = await runGatekeeper(state);

    // Step 4: Reporter
    state = await runReporter(state);

    logMessage('Omega night shift completed all steps successfully.');
  } catch (err: any) {
    logMessage(`Fatal error in night shift orchestrator: ${err.message}`);
    state.error = err.message;
    state.step = 'FAILED';
    saveState(state);
    process.exit(1);
  }
}

main();
