# Omega Night Shift Agent System

An automated multi-agent system built with TypeScript and Omega core framework for continuous technical debt remediation, code inspection, automated fixing, test validation, and morning report generation.

## Architecture

The system consists of four Omega specialized agents coordinated via a robust persistent state machine:

1. **Scout**: Connects to the SonarQube Cloud API using `SONAR_TOKEN` and `SONAR_PROJECT_KEY` to discover open technical debt issues, picking the 5 easiest items.
2. **Fixer**: Clones target repository (`github.com/Omkar4140/WeMakeDev_target`) to `./work` and runs `tirion --prompt` on the chosen issue with `--cd`, `--prompt-permission-mode fail-on-ask`, and `--timeout 900`.
3. **Gatekeeper**: Runs test suite (`npm test`) in `./work`, verifies Sonar quality gates, and opens a Pull Request via GitHub CLI (`gh`) when checks pass.
4. **Reporter**: Generates a comprehensive summary report in `reports/morning-report.md`, maintaining total transparency regarding successes and failures.

## Getting Started

### Prerequisites

- Node.js (version 18 or higher)
- npm

### Installation

```bash
npm install
```

### Running

- Run once:
  ```bash
  npm run once
  ```
- Run nightly mode:
  ```bash
  npm run nightly
  ```

### Testing

```bash
npm test
```

## Logs & State

- State persistence: `runs/state.json`
- Execution logs: `runs/night-shift.log`
- Morning reports: `reports/morning-report.md`