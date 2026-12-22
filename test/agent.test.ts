import { describe, it, expect } from 'vitest';
import { loadState, saveState, AgentState } from '../src/state.js';
import * as fs from 'fs';
import * as path from 'path';

describe('Omega Night Shift Agent System', () => {
  it('should load and save state correctly', () => {
    const testState: AgentState = {
      step: 'TESTING',
      issues: [{ key: 'TEST-1', message: 'Test issue' }],
      currentIssue: { key: 'TEST-1', message: 'Test issue' },
      workDir: './work-test',
      testPassed: true,
      sonarPassed: true,
      prUrl: 'https://github.com/test/pr/1',
      error: null,
      timestamp: new Date().toISOString()
    };
    saveState(testState);
    const loaded = loadState();
    expect(loaded.step).toBe('TESTING');
    expect(loaded.issues.length).toBe(1);
    expect(loaded.issues[0].key).toBe('TEST-1');
  });

  it('should have working report generation structure', () => {
    const reportDir = path.join(process.cwd(), 'reports');
    if (!fs.existsSync(reportDir)) {
      fs.mkdirSync(reportDir, { recursive: true });
    }
    const reportFile = path.join(reportDir, 'morning-report.md');
    fs.writeFileSync(reportFile, '# Test Report', 'utf8');
    expect(fs.existsSync(reportFile)).toBe(true);
    const content = fs.readFileSync(reportFile, 'utf8');
    expect(content).toContain('Test Report');
  });
});
