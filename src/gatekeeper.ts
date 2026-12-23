import * as child_process from 'child_process';
import { logMessage, Issue } from './state.js';
import { toolPath, npmCli } from './bins.js';

export async function runGatekeeper(issue: Issue, workDir: string): Promise<{ success: boolean; prUrl?: string; error?: string }> {
  logMessage(`Gatekeeper agent started for issue ${issue.key} in ${workDir}`);

  // 1. Run npm test
  try {
    logMessage(`Running tests in ${workDir}...`);
    child_process.execFileSync(process.execPath, [npmCli(), 'test'], { cwd: workDir, stdio: 'inherit' });
  } catch (err: any) {
    const msg = `Gatekeeper check failed: npm test failed for ${issue.key}: ${err.message}`;
    logMessage(msg);
    return { success: false, error: msg };
  }

  // 2. Push branch and open pull request with gh
  let prUrl: string;
  let prNumber: string;
  try {
    const branchRes = child_process.execFileSync(toolPath('GIT_BIN'), ['branch', '--show-current'], { cwd: workDir, encoding: 'utf8' }).trim();
    logMessage(`Pushing branch ${branchRes} to remote...`);
    child_process.execSync(`git push -u origin ${branchRes}`, { cwd: workDir, stdio: 'inherit' });

    logMessage(`Opening pull request with gh CLI...`);
    const prTitle = `Tech Debt Night Crew: Fix ${issue.key} - ${issue.message}`;
    const prBody = `Automated fix for SonarQube issue ${issue.key}: ${issue.message}`;
    const prCmd = `gh pr create --title "${prTitle.replace(/"/g, '\\"')}" --body "${prBody.replace(/"/g, '\\"')}"`;
    
    // Capture PR URL if possible
    const prOutput = child_process.execSync(prCmd, { cwd: workDir, encoding: 'utf8' });
    logMessage(`Pull request successfully created for ${issue.key}: ${prOutput}`);
    const match = prOutput.match(/https:\/\/github\.com\/[^\s]+/);
    prUrl = match ? match[0] : 'PR Created';
    const prNumberMatch = prUrl.match(/\/pull\/(\d+)/);
    if (!prNumberMatch) {
      const msg = `Gatekeeper could not extract PR number from URL: ${prUrl}`;
      logMessage(msg);
      return { success: false, error: msg };
    }
    prNumber = prNumberMatch[1];
  } catch (err: any) {
    const msg = `Gatekeeper failed to push or open PR for ${issue.key}: ${err.message}`;
    logMessage(msg);
    return { success: false, error: msg };
  }

  // 3. Poll SonarQube quality gate for the pull request
  const token = process.env.SONAR_TOKEN;
  const projectKey = process.env.SONAR_PROJECT_KEY;
  if (!token || !projectKey) {
    const msg = 'SONAR_TOKEN and SONAR_PROJECT_KEY must be set to poll SonarQube quality gate.';
    logMessage(msg);
    return { success: false, error: msg };
  }

  const sonarUrl = process.env.SONAR_HOST_URL || 'https://sonarcloud.io';
  const qgUrl = `${sonarUrl}/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}&pullRequest=${encodeURIComponent(prNumber)}`;
  const pollIntervalMs = 30 * 1000;
  const deadline = Date.now() + 15 * 60 * 1000;
  let attempt = 0;

  while (Date.now() < deadline) {
    attempt++;
    let status: string | undefined;
    try {
      const res = await fetch(qgUrl, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const data: any = await res.json();
        status = data.projectStatus?.status;
        logMessage(`SonarQube quality gate poll #${attempt} for PR #${prNumber}: status=${status ?? 'unknown'}`);
      } else {
        logMessage(`SonarQube quality gate poll #${attempt} for PR #${prNumber}: HTTP ${res.status} ${res.statusText}`);
      }
    } catch (err: any) {
      logMessage(`SonarQube quality gate poll #${attempt} for PR #${prNumber} error: ${err.message}`);
    }

    if (status === 'OK') {
      return { success: true, prUrl };
    }
    if (status === 'ERROR') {
      const msg = `Quality gate failed for PR #${prNumber}`;
      try {
        child_process.execFileSync(
          toolPath('GH_BIN'),
          ['pr', 'close', prNumber, '--comment', 'Quality gate failed'],
          { cwd: workDir, stdio: 'inherit' }
        );
      } catch (closeErr: any) {
        logMessage(`Failed to close PR #${prNumber}: ${closeErr.message}`);
      }
      logMessage(msg);
      return { success: false, error: msg };
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      break;
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(pollIntervalMs, remainingMs)));
  }

  const msg = 'gate timed out';
  logMessage(`SonarQube quality gate for PR #${prNumber}: ${msg}. Leaving PR open.`);
  return { success: false, error: msg };
}
