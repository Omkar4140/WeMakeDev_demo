import * as child_process from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { logMessage, Issue } from './state.js';
import { toolPath, npmCli } from './bins.js';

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

    child_process.execFileSync(toolPath('GIT_BIN'), ['clone', '-c', 'core.autocrlf=false', repoUrl, workDir], { stdio: 'inherit' });

    const branchName = `nightcrew-${issue.key.toLowerCase()}`;
    child_process.execFileSync(toolPath('GIT_BIN'), ['checkout', '-B', branchName], { cwd: workDir, stdio: 'inherit' });
    const baseCommit = child_process.execFileSync(toolPath('GIT_BIN'), ['rev-parse', 'HEAD'], {
      cwd: workDir,
      encoding: 'utf8'
    }).trim();

    try {
      child_process.execFileSync(process.execPath, [npmCli(), 'install', '--no-audit', '--no-fund'], {
        cwd: workDir,
        stdio: 'inherit',
        timeout: 5 * 60 * 1000
      });
    } catch (err) {
      logMessage(`npm install failed for ${issue.key}: ${err}`);
      return false;
    }

    let lineContext = '';
    if (issue.file && typeof issue.line === 'number' && issue.line >= 1) {
      const filePath = path.join(workDir, issue.file);
      if (fs.existsSync(filePath)) {
        const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
        const targetLine = lines[issue.line - 1];
        if (targetLine !== undefined) {
          lineContext = ` Line ${issue.line} of ${issue.file} currently reads: ${targetLine}. Change only that line.`;
        }
      }
    }

    const prompt = `In ${issue.file || '.'} near line ${issue.line ?? 'unknown'}, SonarQube reports: ${issue.message}. Read the file with read_slice using path, start_line and end_line only, no search argument. Then call apply_patch with only an operations list of search_replace operations, no sha256. Change only what the issue needs. Do not run tests, npm or any shell commands. Only edit the file; the pipeline verifies it afterwards.${lineContext}`;
    const permissionMode = process.env.TIRION_PERMISSION_MODE || 'fail-on-ask';
    const timeoutMs = 900 * 1000;

    logMessage(`Executing tirion for issue ${issue.key}`);
    try {
      child_process.execFileSync(
        toolPath('TIRION_BIN'),
        ['--prompt', prompt, '--cd', workDir, '--prompt-permission-mode', permissionMode, '--timeout', '900'],
        { stdio: 'inherit', timeout: timeoutMs }
      );
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        logMessage(`Failed to launch tirion for ${issue.key}: ${err.message || err}`);
        return false;
      }
      logMessage(`tirion exited with status ${err?.status ?? 'unknown'} for ${issue.key}; checking working tree for changes.`);
    }

    child_process.execFileSync(toolPath('GIT_BIN'), ['reset', '--mixed', baseCommit], { cwd: workDir, stdio: 'inherit' });

    const statusOutput = child_process.execFileSync(toolPath('GIT_BIN'), ['status', '--porcelain'], {
      cwd: workDir,
      encoding: 'utf8'
    }).trim();

    if (!statusOutput) {
      logMessage('no change produced');
      return false;
    }

    if (typeof issue.line === 'number') {
      const diffOutput = child_process.execFileSync(toolPath('GIT_BIN'), ['diff', '-U0'], {
        cwd: workDir,
        encoding: 'utf8'
      });
      const hunkRegex = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm;
      let hitReportedLine = false;
      let match: RegExpExecArray | null;
      while ((match = hunkRegex.exec(diffOutput)) !== null) {
        const startOld = Number(match[1]);
        const countOld = match[2] === undefined ? 1 : Number(match[2]);
        const rangeEnd = countOld > 0 ? startOld + countOld - 1 : startOld;
        if (issue.line >= startOld - 2 && issue.line <= rangeEnd + 2) {
          hitReportedLine = true;
          break;
        }
      }

      if (!hitReportedLine) {
        child_process.execFileSync(toolPath('GIT_BIN'), ['checkout', '.'], { cwd: workDir, stdio: 'inherit' });
        logMessage('edit missed the reported line');
        return false;
      }
    }

    child_process.execFileSync(toolPath('GIT_BIN'), ['add', '-A'], { cwd: workDir, stdio: 'inherit' });
    child_process.execFileSync(toolPath('GIT_BIN'), ['commit', '-m', issue.message], { cwd: workDir, stdio: 'inherit' });

    logMessage(`Fixer completed successfully for ${issue.key}`);
    return true;
  } catch (err) {
    logMessage(`Fixer execution failed or timed out for ${issue.key}: ${err}`);
    return false;
  }
}
