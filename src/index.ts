import * as dotenv from 'dotenv';
import * as path from 'path';
import { defineWorkflow } from '@future-agi/omega-core';
import { loadState, saveState, logMessage, writeCheckpoint, loadCheckpoint, WorkflowState } from './state.js';
import { runScout } from './scout.js';
import { runFixer } from './fixer.js';
import { runGatekeeper } from './gatekeeper.js';
import { runReporter } from './reporter.js';

dotenv.config();

const nightShiftWorkflow = defineWorkflow({
  name: 'tech-debt-night-shift',
  steps: [
    { id: 'scout', kind: 'agent' },
    { id: 'fixer', kind: 'agent' },
    { id: 'gatekeeper', kind: 'agent' },
    { id: 'reporter', kind: 'agent' }
  ]
});

export async function executeWorkflow(isNightly: boolean): Promise<void> {
  logMessage(`Omega night shift orchestrator started (nightly: ${isNightly})`);

  let state = loadCheckpoint() || loadState();

  try {
    // Step 1: Scout
    if (state.step === 'IDLE' || state.step === 'SCOUT') {
      state.step = 'SCOUT';
      logMessage('Executing step: scout');
      const issues = await runScout();
      state.issues = issues;
      state.currentIndex = 0;
      state.results = [];
      state.step = 'FIXER';
      writeCheckpoint(state);
      saveState(state);
    }

    // Step 2 & 3: Fixer & Gatekeeper loop over issues
    while (state.currentIndex < state.issues.length) {
      const issue = state.issues[state.currentIndex];
      state.currentIssue = issue;
      logMessage(`Processing issue [${state.currentIndex + 1}/${state.issues.length}]: ${issue.key} - ${issue.message}`);

      // Fixer step
      state.step = 'FIXER';
      writeCheckpoint(state);
      saveState(state);

      const fixed = await runFixer(issue, state.workDir);
      if (!fixed) {
        state.results.push({
          issueKey: issue.key,
          attempted: true,
          success: false,
          error: 'Fixer agent failed or timed out during code modification.'
        });
        state.currentIndex++;
        writeCheckpoint(state);
        saveState(state);
        continue;
      }

      // Gatekeeper step
      state.step = 'GATEKEEPER';
      writeCheckpoint(state);
      saveState(state);

      const gateRes = await runGatekeeper(issue, state.workDir);
      if (gateRes.success) {
        state.results.push({
          issueKey: issue.key,
          attempted: true,
          success: true,
          prUrl: gateRes.prUrl || 'PR Created'
        });
      } else {
        state.results.push({
          issueKey: issue.key,
          attempted: true,
          success: false,
          error: gateRes.error || 'Gatekeeper checks failed. Fix discarded.'
        });
      }

      state.currentIndex++;
      writeCheckpoint(state);
      saveState(state);
    }

    // Step 4: Reporter
    state.step = 'REPORTER';
    writeCheckpoint(state);
    saveState(state);

    logMessage('Executing step: reporter');
    await runReporter(state);

    state.step = 'COMPLETED';
    writeCheckpoint(state);
    saveState(state);
    logMessage('Omega night shift completed all steps successfully.');

  } catch (err: any) {
    logMessage(`Fatal error in night shift orchestrator: ${err.message}`);
    state.error = err.message;
    state.step = 'FAILED';
    writeCheckpoint(state);
    saveState(state);
    process.exit(1);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const isNightly = args.includes('--nightly');

  if (isNightly) {
    const stopTimeEnv = process.env.STOP_TIME || '06:00';
    logMessage(`Starting nightly scheduled run. Will loop until ${stopTimeEnv} or completion.`);

    while (true) {
      const now = new Date();
      const currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      
      if (currentTimeStr === stopTimeEnv) {
        logMessage(`Reached stop time ${stopTimeEnv}. Exiting nightly loop.`);
        break;
      }

      await executeWorkflow(true);

      const state = loadState();
      if (state.step === 'COMPLETED' || state.step === 'FAILED') {
        logMessage('Nightly run finished pass. Exiting...');
        break;
      }

      // Sleep for 5 minutes before checking again
      await new Promise(resolve => setTimeout(resolve, 300000));
    }
  } else {
    await executeWorkflow(false);
  }
}

if (process.env.NODE_ENV !== 'test') {
  main().catch(err => {
    console.error('Fatal error in CLI:', err);
    process.exit(1);
  });
}
