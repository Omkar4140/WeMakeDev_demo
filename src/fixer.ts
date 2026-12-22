import * as child_process from 'child_process';
import * as fs from 'fs';
import { logMessage, Issue } from './state.js';

export async function runFixer(issue: Issue, workDir: string): Promise<boolean> {
  logMessage(`Fixer agent started for issue ${issue.key} on file ${issue.file || 'unknown'}`);

  try {
    if (fs.existsSync(workDir)) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }

    const repoUrl = process.env.TARGET_REPO_URL;
    if (!repoUrl) {
      logMessage('Error: TARGET_REPO_URL is not set.');
      return false;
    }

    child_process.execFileSync('git', ['clone', repoUrl, workDir], { stdio: 'inherit' });

    const branchName = `nightcrew-${issue.key.toLowerCase()}`;
    child_process.execFileSync('git', ['checkout', '-B', branchName], { cwd: workDir, stdio: 'inherit' });

    const prompt = `In ${issue.file || '.'} near line ${issue.line ?? 'unknown'}, SonarQube reports: ${issue.message}. Read the file with read_slice using path, start_line and end_line only, no search argument. Then call apply_patch with only an operations list of search_replace operations, no sha256. Change only what the issue needs.`;
    const timeoutMs = 900 * 1000;

    logMessage(`Executing tirion for issue ${issue.key}`);
    child_process.execFileSync(
      'tirion',
      ['--prompt', prompt, '--cd', workDir, '--prompt-permission-mode', 'auto-approve-ask', '--timeout', '900'],
      { stdio: 'inherit', timeout: timeoutMs }
    );

    let hasChanges = false;
    try {
      child_process.execFileSync('git', ['diff', '--quiet'], { cwd: workDir });
    } catch (err: any) {
      if (err.status === 1) {
        hasChanges = true;
      } else {
        throw err;
      }
    }

    if (!hasChanges) {
      logMessage('no change produced');
      return false;
    }

    child_process.execFileSync('git', ['add', '-A'], { cwd: workDir, stdio: 'inherit' });
    child_process.execFileSync('git', ['commit', '-m', issue.message], { cwd: workDir, stdio: 'inherit' });

    logMessage(`Fixer completed successfully for ${issue.key}`);
    return true;
  } catch (err) {
    logMessage(`Fixer execution failed or timed out for ${issue.key}: ${err}`);
    return false;
  }
}
