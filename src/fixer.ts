import * as child_process from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { logMessage, Issue } from './state.js';

export async function runFixer(issue: Issue, workDir: string): Promise<boolean> {
  logMessage(`Fixer agent started for issue ${issue.key} on file ${issue.file || 'unknown'}`);
  
  if (!fs.existsSync(workDir)) {
    fs.mkdirSync(workDir, { recursive: true });
  }

  // Ensure git repo in workDir
  try {
    child_process.execSync('git status', { cwd: workDir, stdio: 'ignore' });
  } catch {
    try {
      child_process.execSync('git init', { cwd: workDir, stdio: 'ignore' });
    } catch (e) {
      logMessage(`Failed to init git in workDir: ${e}`);
    }
  }

  const branchName = `fix-${issue.key.toLowerCase()}-${Date.now()}`;
  try {
    child_process.execSync(`git checkout -b ${branchName}`, { cwd: workDir, stdio: 'ignore' });
  } catch {
    // maybe already on branch
  }

  const prompt = `Fix the following SonarQube issue in ${issue.file || '.'}: ${issue.message}. Make minimal, clean code changes.`;
  const timeoutMs = 600 * 1000; // 600 seconds

  const cmd = `tirion --prompt "${prompt.replace(/"/g, '\\"')}" --cd "${workDir}" --prompt-permission-mode fail-on-ask --timeout 600`;
  logMessage(`Executing fixer command: ${cmd}`);

  try {
    child_process.execSync(cmd, { stdio: 'inherit', timeout: timeoutMs });
    logMessage(`Fixer completed successfully for ${issue.key}`);
    return true;
  } catch (err) {
    logMessage(`Fixer execution failed or timed out for ${issue.key}: ${err}`);
    return false;
  }
}
