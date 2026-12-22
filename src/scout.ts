import * as fs from 'fs';
import { logMessage, Issue } from './state.js';

export async function runScout(): Promise<Issue[]> {
  logMessage('Scout agent started: calling SonarQube Cloud API...');
  const token = process.env.SONAR_TOKEN;
  const projectKey = process.env.SONAR_PROJECT_KEY;
  const sonarUrl = process.env.SONAR_HOST_URL || 'https://sonarcloud.io';

  if (!token || !projectKey) {
    const errMsg = 'SONAR_TOKEN and SONAR_PROJECT_KEY must be set.';
    logMessage(`Error: ${errMsg}`);
    throw new Error(errMsg);
  }

  try {
    const url = `${sonarUrl}/api/issues/search?componentKeys=${encodeURIComponent(projectKey)}&statuses=OPEN&ps=100`;
    const response = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json'
      }
    });

    if (!response.ok) {
      throw new Error(`SonarQube API returned status ${response.status} ${response.statusText}`);
    }

    const data: any = await response.json();
    const rawIssues = data.issues || [];

    const issues: Issue[] = rawIssues.map((item: any) => {
      const component = item.component || '';
      const file = component.includes(':') ? component.split(':')[1] : component;
      return {
        key: item.key,
        rule: item.rule,
        severity: item.severity,
        component,
        message: item.message,
        file,
        line: item.line
      };
    });

    const rawMaxIssues = process.env.MAX_ISSUES_TOTAL;
    const parsedMaxIssues = rawMaxIssues !== undefined && rawMaxIssues.trim() !== '' ? Number(rawMaxIssues) : 20;
    const maxIssuesTotal = Number.isFinite(parsedMaxIssues) && parsedMaxIssues >= 0 ? Math.floor(parsedMaxIssues) : 20;

    const defaultPreferredRules = 'javascript:S6861,javascript:S1481,javascript:S1128,javascript:S3504,javascript:S1854';
    const rawPreferredRules = process.env.PREFERRED_RULES;
    const preferredRulesSource = rawPreferredRules !== undefined && rawPreferredRules.trim() !== '' ? rawPreferredRules : defaultPreferredRules;
    const preferredRules = new Set(
      preferredRulesSource
        .split(',')
        .map(rule => rule.trim())
        .filter(Boolean)
    );

    const severityRank: Record<string, number> = {
      INFO: 0,
      MINOR: 1,
      MAJOR: 2,
      CRITICAL: 3,
      BLOCKER: 4
    };

    const selected = issues
      .filter((i: Issue) => Boolean(i.file && !i.file.includes('*') && typeof i.line === 'number'))
      .sort((a: Issue, b: Issue) => {
        const aPref = a.rule !== undefined && preferredRules.has(a.rule) ? 0 : 1;
        const bPref = b.rule !== undefined && preferredRules.has(b.rule) ? 0 : 1;
        if (aPref !== bPref) {
          return aPref - bPref;
        }
        return (severityRank[a.severity] ?? Number.MAX_SAFE_INTEGER) - (severityRank[b.severity] ?? Number.MAX_SAFE_INTEGER);
      })
      .slice(0, maxIssuesTotal);

    const preferredCount = selected.filter((i: Issue) => i.rule !== undefined && preferredRules.has(i.rule)).length;
    logMessage(`Scout found ${issues.length} open issues and selected ${selected.length} (${preferredCount} from preferred rules).`);
    return selected;
  } catch (err: any) {
    logMessage(`Error calling SonarQube API: ${err.message}. Ending run as failed.`);
    throw new Error(`SonarQube API call failed: ${err.message}`);
  }
}
