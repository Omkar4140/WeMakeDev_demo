import * as dotenv from 'dotenv';
import { loadState, saveState, logMessage, writeCheckpoint, loadCheckpoint } from './state.js';
import { runScout } from './scout.js';
import { runIssueThroughOmega } from './omega.js';
import { runReporter } from './reporter.js';

dotenv.config();

function parseNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export async function executeWorkflow(isNightly: boolean): Promise<void> {
  logMessage(`Omega night shift orchestrator started (nightly: ${isNightly})`);

  let state = loadCheckpoint() || loadState();
  if (!Array.isArray(state.processedKeys)) {
    state.processedKeys = [];
  }
  const maxIssuesPerCycle = parseNumberEnv('MAX_ISSUES_PER_CYCLE', 3);

  try {
    // Step 1: Scout
    if (state.step === 'IDLE' || state.step === 'SCOUT' || state.step === 'COMPLETED' || state.step === 'FAILED') {
      state.step = 'SCOUT';
      logMessage('Executing step: scout');
      const allIssues = await runScout();
      const processedSet = new Set(state.processedKeys);
      state.issues = allIssues
        .filter(issue => !processedSet.has(issue.key))
        .slice(0, maxIssuesPerCycle);
      state.currentIndex = 0;
      if (!Array.isArray(state.results)) {
        state.results = [];
      }
      state.error = null;
      state.step = 'FIXER';
      writeCheckpoint(state);
      saveState(state);
    }

    // Step 2 & 3: Fixer & Gatekeeper loop over issues
    let processedThisCycle = 0;
    while (state.currentIndex < state.issues.length && processedThisCycle < maxIssuesPerCycle) {
      const issue = state.issues[state.currentIndex];
      if (state.processedKeys.includes(issue.key)) {
        state.currentIndex++;
        writeCheckpoint(state);
        saveState(state);
        continue;
      }
      state.currentIssue = issue;
      logMessage(`Processing issue [${state.currentIndex + 1}/${state.issues.length}]: ${issue.key} - ${issue.message}`);

      // Fixer & Gatekeeper via Omega workflow
      state.step = 'FIXER';
      writeCheckpoint(state);
      saveState(state);

      const gateRes = await runIssueThroughOmega(issue, state.workDir);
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

      if (!state.processedKeys.includes(issue.key)) {
        state.processedKeys.push(issue.key);
      }
      processedThisCycle++;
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
    const message = err?.message ?? String(err);
    logMessage(`Fatal error in night shift orchestrator: ${message}`);
    state.error = message;
    state.step = 'FAILED';
    writeCheckpoint(state);
    saveState(state);
    throw err;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const isNightly = args.includes('--nightly');

  if (isNightly) {
    const startTime = Date.now();
    const nightlyHours = parseNumberEnv('NIGHTLY_HOURS', 7);
    const maxDurationMs = nightlyHours * 60 * 60 * 1000;
    const cyclePauseMinutes = parseNumberEnv('CYCLE_PAUSE_MINUTES', 15);
    const cyclePauseMs = cyclePauseMinutes * 60 * 1000;
    let cycle = 0;

    logMessage(`Starting nightly scheduled run for ${nightlyHours} hours.`);

    while (Date.now() - startTime < maxDurationMs) {
      cycle++;
      const elapsedMinutes = ((Date.now() - startTime) / 60000).toFixed(1);
      logMessage(`Nightly cycle ${cycle} started (elapsed: ${elapsedMinutes} minutes)`);

      try {
        await executeWorkflow(true);
      } catch (err: any) {
        const message = err?.message ?? String(err);
        logMessage(`Nightly cycle ${cycle} failed: ${message}. Will continue after pause.`);
      }

      const remainingMs = maxDurationMs - (Date.now() - startTime);
      if (remainingMs <= 0) {
        logMessage(`Reached NIGHTLY_HOURS limit (${nightlyHours}h) after cycle ${cycle}. Exiting nightly loop.`);
        break;
      }

      await new Promise(resolve => setTimeout(resolve, Math.min(cyclePauseMs, remainingMs)));
    }
  } else {
    try {
      await executeWorkflow(false);
    } catch (err: any) {
      const message = err?.message ?? String(err);
      logMessage(`Workflow run failed: ${message}`);
      process.exit(1);
    }
  }
}

if (process.env.NODE_ENV !== 'test') {
  main().catch(err => {
    console.error('Fatal error in CLI:', err);
    process.exit(1);
  });
}
