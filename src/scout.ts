import * as fs from 'fs';
import { logMessage, Issue } from './state.js';

export async function runScout(): Promise<Issue[]> {
  logMessage('Scout agent started: calling SonarQube Cloud API...');
  const token = process.env.SONAR_TOKEN;
  const projectKey = process.env.SONAR_PROJECT_KEY;
  const sonarUrl = process.env.SONAR_HOST_URL || 'https://sonarcloud.io';

  if (!token || !projectKey) {
    const errMsg = 'SONAR_TOKEN and SONAR_PROJECT_KEY must be set. Removing all mock/fallback issues as required.';
    logMessage(`Error: ${errMsg}`);
    throw new Error(errMsg);
  }

  try {
    const url = `${sonarUrl}/api/issues/search?componentKeys=${encodeURIComponent(projectKey)}&severities=LOW&statuses=OPEN`;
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

    // Pick up to 5 low-severity single-file issues
    const filtered = issues
      .filter((i: Issue) => i.severity === 'LOW' && i.file && !i.file.includes('*'))
      .slice(0, 5);

    logMessage(`Scout found ${filtered.length} low-severity single-file issues.`);
    return filtered;
  } catch (err: any) {
    logMessage(`Error calling SonarQube API: ${err.message}. Ending run as failed.`);
    throw new Error(`SonarQube API call failed: ${err.message}`);
  }
}
