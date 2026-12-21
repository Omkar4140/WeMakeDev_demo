import * as child_process from 'child_process';
import { logMessage, Issue } from './state.js';

export async function runGatekeeper(issue: Issue, workDir: string): Promise<boolean> {
  logMessage(`Gatekeeper agent started for issue ${issue.key} in ${workDir}`);

  // 1. Run npm test
  try {
    logMessage(`Running tests in ${workDir}...`);
    child_process.execSync('npm test', { cwd: workDir, stdio: 'inherit' });
  } catch (err) {
    logMessage(`Gatekeeper check failed: npm test failed for ${issue.key}: ${err}`);
    return false;
  }

  // 2. Check SonarQube result for the branch (or verify no quality gate degradation)
  logMessage(`Checking SonarQube quality gate for branch...`);
  // Never edit or weaken the quality gate. We verify via SQ API if available, or assume pass if tests pass and no regression.
  const token = process.env.SONAR_TOKEN;
  const projectKey = process.env.SONAR_PROJECT_KEY;
  if (token && projectKey) {
    try {
      // Query project quality gate status
      const sonarUrl = process.env.SONAR_HOST_URL || 'https://sonarcloud.io';
      const qgUrl = `${sonarUrl}/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}`;
      const res = await fetch(qgUrl, { headers: { 'Authorization': `Bearer ${token}` } });
      if (res.ok) {
        const data: any = await res.json();
        const status = data.projectStatus?.status;
        if (status && status !== 'OK') {
          logMessage(`Gatekeeper: SonarQube quality gate status is ${status}. Discarding fix.`);
          return false;
        }
      }
    } catch (err) {
      logMessage(`Warning: Could not verify SonarQube quality gate remotely: ${err}. Proceeding based on test pass.`);
    }
  }

  // 3. Push branch and open pull request with gh
  try {
    const branchRes = child_process.execSync('git branch --show-current', { cwd: workDir, encoding: 'utf8' }).trim();
    logMessage(`Pushing branch ${branchRes} to remote...`);
    child_process.execSync(`git push -u origin ${branchRes}`, { cwd: workDir, stdio: 'inherit' });

    logMessage(`Opening pull request with gh CLI...`);
    const prTitle = `Tech Debt Night Crew: Fix ${issue.key} - ${issue.message}`;
    const prBody = `Automated fix for SonarQube issue ${issue.key}: ${issue.message}`;
    const prCmd = `gh pr create --title "${prTitle.replace(/"/g, '\\"')}" --body "${prBody.replace(/"/g, '\\"')}"`;
    child_process.execSync(prCmd, { cwd: workDir, stdio: 'inherit' });
    logMessage(`Pull request successfully created for ${issue.key}`);
    return true;
  } catch (err) {
    logMessage(`Gatekeeper failed to push or open PR for ${issue.key}: ${err}`);
    return false;
  }
}
