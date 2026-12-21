import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import { loadState, saveState, logMessage, WorkflowState } from './state.js';
import { runScout } from './scout.js';
import { runFixer } from './fixer.js';
import { runGatekeeper } from './gatekeeper.js';
import { runReporter } from './reporter.js';

dotenv.config();

const WORK_DIR = path.resolve(process.cwd(), 'runs', 'work-repo');

export async function runWorkflowOnce(): Promise<void> {
  logMessage('Starting Tech Debt Night Crew workflow run (once)...');
  let state = loadState();

  if (state.step === 'IDLE' || state.step === 'COMPLETED') {
    state.step = 'SCOUTING';
    state.issues = [];
    state.currentIndex = 0;
    state.results = [];
    saveState(state);
  }

  if (state.step === 'SCOUTING') {
    logMessage('Step: SCOUTING');
    const issues = await runScout();
    state.issues = issues;
    state.step = 'FIXING';
    state.currentIndex = 0;
    saveState(state);
  }

  while (state.step === 'FIXING' || state.step === 'GATEKEEPING') {
    if (state.currentIndex >= state.issues.length) {
      state.step = 'REPORTING';
      saveState(state);
      break;
    }

    const issue = state.issues[state.currentIndex];
    logMessage(`Processing issue [${state.currentIndex + 1}/${state.issues.length}]: ${issue.key}`);

    state.step = 'FIXING';
    saveState(state);

    const fixed = await runFixer(issue, WORK_DIR);
    if (!fixed) {
      state.results.push({
        issueKey: issue.key,
        attempted: true,
        success: false,
        error: 'Fixer agent failed or timed out during code modification.'
      });
      state.currentIndex++;
      saveState(state);
      continue;
    }

    state.step = 'GATEKEEPING';
    saveState(state);

    const passed = await runGatekeeper(issue, WORK_DIR);
    if (passed) {
      state.results.push({
        issueKey: issue.key,
        attempted: true,
        success: true,
        prUrl: 'Opened via gh'
      });
    } else {
      state.results.push({
        issueKey: issue.key,
        attempted: true,
        success: false,
        error: 'Gatekeeper checks (tests or SonarQube quality gate) failed. Fix discarded.'
      });
    }

    state.currentIndex++;
    state.step = 'FIXING';
    saveState(state);
  }

  if (state.step === 'REPORTING') {
    logMessage('Step: REPORTING');
    await runReporter(state);
    state.step = 'COMPLETED';
    saveState(state);
    logMessage('Tech Debt Night Crew workflow run completed successfully.');
  }
}

export async function runNightly(): Promise<void> {
  const stopTimeEnv = process.env.STOP_TIME || '06:00';
  logMessage(`Starting nightly scheduled run. Will loop until ${stopTimeEnv} or completion.`);

  while (true) {
    const now = new Date();
    const currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    
    if (currentTimeStr === stopTimeEnv) {
      logMessage(`Reached stop time ${stopTimeEnv}. Exiting nightly loop.`);
      break;
    }

    await runWorkflowOnce();

    // Reset state to IDLE for next nightly loop iteration if desired, or break if single pass done
    const state = loadState();
    if (state.step === 'COMPLETED') {
      logMessage('Nightly run completed full pass. Waiting before next check or exiting...');
      break;
    }

    // Sleep for 5 minutes before checking again
    await new Promise(resolve => setTimeout(resolve, 300000));
  }
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0] || 'once';

  if (command === 'once') {
    await runWorkflowOnce();
  } else if (command === 'nightly') {
    await runNightly();
  } else {
    console.log('Unknown command. Use: npm run once OR npm run nightly');
  }
}

if (process.env.NODE_ENV !== 'test') {
  main().catch(err => {
    console.error('Fatal error in CLI:', err);
    process.exit(1);
  });
}
