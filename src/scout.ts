import * as fs from 'fs';
import * as path from 'path';
import { logMessage } from './state.js';

export interface Issue {
  key: string;
  severity: string;
  component: string;
  message: string;
  file?: string;
}

export async function runScout(): Promise<Issue[]> {
  logMessage('Scout agent started: calling SonarQube Cloud API...');
  const token = process.env.SONAR_TOKEN;
  const projectKey = process.env.SONAR_PROJECT_KEY;
  const sonarUrl = process.env.SONAR_HOST_URL || 'https://sonarcloud.io';

  if (!token || !projectKey) {
    logMessage('Warning: SONAR_TOKEN or SONAR_PROJECT_KEY not provided. Using mock/sample open issues for demonstration.');
    return [
      { key: 'ISSUE-1', severity: 'LOW', component: 'src/utils.ts', message: 'Unused variable in utils', file: 'src/utils.ts' },
      { key: 'ISSUE-2', severity: 'LOW', component: 'src/index.ts', message: 'Missing return type on helper', file: 'src/index.ts' },
      { key: 'ISSUE-3', severity: 'LOW', component: 'src/config.ts', message: 'Prefer const over let', file: 'src/config.ts' },
      { key: 'ISSUE-4', severity: 'LOW', component: 'src/logger.ts', message: 'Console log statement found', file: 'src/logger.ts' },
      { key: 'ISSUE-5', severity: 'LOW', component: 'src/helper.ts', message: 'Empty block statement', file: 'src/helper.ts' }
    ];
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
      throw new Error(`SonarQube API returned status ${response.status}`);
    }

    const data: any = await response.json();
    const rawIssues = data.issues || [];

    const issues: Issue[] = rawIssues.map((item: any) => ({
      key: item.key,
      severity: item.severity,
      component: item.component,
      message: item.message,
      file: item.component.includes(':') ? item.component.split(':')[1] : item.component
    }));

    // Filter for single file / easiest low severity issues, pick top 5
    const filtered = issues.filter(i => i.severity === 'LOW').slice(0, 5);
    logMessage(`Scout found ${filtered.length} easy issues.`);
    return filtered;
  } catch (err) {
    logMessage(`Error calling SonarQube API: ${err}. Falling back to default list.`);
    return [
      { key: 'ISSUE-MOCK-1', severity: 'LOW', component: 'src/main.ts', message: 'Minor style issue', file: 'src/main.ts' }
    ];
  }
}
