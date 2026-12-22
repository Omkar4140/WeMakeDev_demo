import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export function getDefaultWorkDir(): string {
  return process.env.WORK_DIR?.trim() || path.join(os.tmpdir(), 'nightcrew-work');
}

const RUNS_DIR = path.resolve(process.cwd(), 'runs');
const LOG_FILE = path.join(RUNS_DIR, 'night-shift.log');
const STATE_FILE = path.join(RUNS_DIR, 'state.json');
const CHECKPOINT_FILE = path.join(RUNS_DIR, 'checkpoint.json');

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
  console.log(`[${timestamp}] ${message}`);
}

export interface Issue {
  key: string;
  rule?: string;
  severity: string;
  component: string;
  message: string;
  file?: string;
  line?: number;
}

export interface IssueResult {
  issueKey: string;
  attempted: boolean;
  success: boolean;
  prUrl?: string;
  error?: string;
}

export interface WorkflowState {
  step: 'IDLE' | 'SCOUT' | 'FIXER' | 'GATEKEEPER' | 'REPORTER' | 'COMPLETED' | 'FAILED';
  issues: Issue[];
  processedKeys: string[];
  currentIndex: number;
  currentIssue?: Issue;
  results: IssueResult[];
  workDir: string;
  testPassed?: boolean;
  sonarPassed?: boolean;
  prUrl?: string;
  error?: string | null;
  timestamp: string;
}

const defaultState: WorkflowState = {
  step: 'IDLE',
  issues: [],
  processedKeys: [],
  currentIndex: 0,
  results: [],
  workDir: getDefaultWorkDir(),
  error: null,
  timestamp: new Date().toISOString()
};

export function loadState(): WorkflowState {
  ensureRunsDir();
  if (fs.existsSync(STATE_FILE)) {
    try {
      const data = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(data);
      return {
        ...defaultState,
        ...parsed,
        workDir: parsed.workDir || getDefaultWorkDir(),
        processedKeys: Array.isArray(parsed.processedKeys) ? parsed.processedKeys : []
      };
    } catch (err) {
      logMessage(`Warning: failed to load state file: ${err}`);
    }
  }
  return { ...defaultState, processedKeys: [], workDir: getDefaultWorkDir() };
}

export function saveState(state: WorkflowState): void {
  ensureRunsDir();
  state.timestamp = new Date().toISOString();
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    logMessage(`Error: failed to save state file: ${err}`);
  }
}

export function writeCheckpoint(state: WorkflowState): void {
  ensureRunsDir();
  state.timestamp = new Date().toISOString();
  const tempFile = `${CHECKPOINT_FILE}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tempFile, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tempFile, CHECKPOINT_FILE);
  } catch (err) {
    logMessage(`Error writing checkpoint: ${err}`);
    try {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    } catch {}
  }
}

export function loadCheckpoint(): WorkflowState | null {
  if (fs.existsSync(CHECKPOINT_FILE)) {
    try {
      const data = fs.readFileSync(CHECKPOINT_FILE, 'utf8');
      const parsed = JSON.parse(data);
      return {
        ...defaultState,
        ...parsed,
        workDir: parsed.workDir || getDefaultWorkDir(),
        processedKeys: Array.isArray(parsed.processedKeys) ? parsed.processedKeys : []
      };
    } catch (err) {
      logMessage(`Warning: failed to load checkpoint: ${err}`);
    }
  }
  return null;
}
