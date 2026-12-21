import * as fs from 'fs';
import * as path from 'path';
import { logMessage, WorkflowState } from './state.js';

export async function runReporter(state: WorkflowState): Promise<void> {
  logMessage('Reporter agent started: generating reports/morning-report.md');

  const reportsDir = path.resolve(process.cwd(), 'reports');
  if (!fs.existsSync(reportsDir)) {
    fs.mkdirSync(reportsDir, { recursive: true });
  }

  const reportPath = path.join(reportsDir, 'morning-report.md');

  const timestamp = new Date().toISOString();
  let content = `# Morning Report - Tech Debt Night Crew\n\nGenerated at: ${timestamp}\n\n`;
  content += `## Summary of Attempted Issues\n\n`;

  if (state.results.length === 0) {
    content += `No issues were processed in this run.\n\n`;
  } else {
    for (const res of state.results) {
      content += `- **Issue:** ${res.issueKey}\n`;
      content += `  - **Attempted:** ${res.attempted ? 'Yes' : 'No'}\n`;
      content += `  - **Success / PR Opened:** ${res.success ? 'Yes (' + (res.prUrl || 'PR Created') + ')' : 'No'}\n`;
      if (res.error) {
        content += `  - **Failure Reason:** ${res.error}\n`;
      }
      content += `\n`;
    }
  }

  content += `## Human Intervention Needed\n\n`;
  const failures = state.results.filter(r => !r.success);
  if (failures.length === 0) {
    content += `All attempted issues were successfully resolved and PRs opened! No human intervention needed.\n`;
  } else {
    content += `The following issues failed automated verification or PR creation and require human review:\n`;
    for (const f of failures) {
      content += `- **${f.issueKey}**: ${f.error || 'Unknown failure'}\n`;
    }
  }

  fs.writeFileSync(reportPath, content, 'utf8');
  logMessage(`Morning report written to ${reportPath}`);
}
