import * as fs from 'fs';
import * as path from 'path';

const RUNS_DIR = path.resolve(process.cwd(), 'runs');
const LOG_FILE = path.join(RUNS_DIR, 'night-shift.log');
const STATE_FILE = path.join(RUNS_DIR, 'state.json');

export function ensureRunsDir(): void {
  if (!fs.existsSync(RUNS_DIR)) {
    fs.mkdirSync(RUNS_DIR, { recursive: true });
  }
}

export function logMessage(message: string): void {
  ensureRunsDir();
  const timestamp = new Date().toISOString();
  const line = `[${timestamp}] ${message}\n`;
  try {
    fs.appendFileSync(LOG_FILE, line, 'utf8');
  } catch (err) {
    console.error('Failed to write log:', err);
  }
  console.log(`[LOG] ${message}`);
}

export interface WorkflowState {
  step: 'IDLE' | 'SCOUTING' | 'FIXING' | 'GATEKEEPING' | 'REPORTING' | 'COMPLETED';
  issues: any[];
  currentIndex: number;
  results: {
    issueKey: string;
    attempted: boolean;
    success: boolean;
    prUrl?: string;
    error?: string;
  }[];
}

const defaultState: WorkflowState = {
  step: 'IDLE',
  issues: [],
  currentIndex: 0,
  results: []
};

export function loadState(): WorkflowState {
  ensureRunsDir();
  if (fs.existsSync(STATE_FILE)) {
    try {
      const data = fs.readFileSync(STATE_FILE, 'utf8');
      return JSON.parse(data);
    } catch (err) {
      logMessage(`Warning: failed to load state file: ${err}`);
    }
  }
  return { ...defaultState };
}

export function saveState(state: WorkflowState): void {
  ensureRunsDir();
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    logMessage(`Error: failed to save state file: ${err}`);
  }
}
