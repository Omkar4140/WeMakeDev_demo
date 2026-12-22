import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WorkflowState } from '../src/state.js';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

describe('Omega Night Shift Agent System with Temp Folder', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-test-'));
    vi.spyOn(process, 'cwd').mockReturnValue(tempDir);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('should handle workflow state structure correctly in temp folder', () => {
    const testState: WorkflowState = {
      step: 'SCOUT',
      issues: [{ key: 'TEST-1', severity: 'LOW', component: 'src/foo.ts', message: 'Test issue' }],
      processedKeys: [],
      currentIndex: 0,
      results: [],
      workDir: path.join(tempDir, 'work'),
      error: null,
      timestamp: new Date().toISOString()
    };

    const stateFile = path.join(tempDir, 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify(testState, null, 2), 'utf8');

    const loaded = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    expect(loaded.step).toBe('SCOUT');
    expect(loaded.issues.length).toBe(1);
    expect(loaded.issues[0].key).toBe('TEST-1');
  });

  it('should write morning report correctly to temp folder', () => {
    const reportDir = path.join(tempDir, 'reports');
    fs.mkdirSync(reportDir, { recursive: true });
    const reportFile = path.join(reportDir, 'morning-report.md');
    fs.writeFileSync(reportFile, '# Morning Report\nAll good', 'utf8');
    expect(fs.existsSync(reportFile)).toBe(true);
    const content = fs.readFileSync(reportFile, 'utf8');
    expect(content).toContain('Morning Report');
  });
});
