# Omega Night Shift Agent System

TypeScript orchestration that pulls open low-severity SonarQube issues, runs Tirion on a fresh clone of a target repository, verifies each fix with tests and the pull-request SonarQube quality gate, and writes a markdown morning report. Per-issue execution runs inside an `@future-agi/omega-core` workflow with atomic JSON checkpointing.

The orchestration code in this repository was drafted with Antigravity. At runtime, Tirion (`tirion`) performs the actual code remediation on the target repository.

## Setup

### Prerequisites

- Node.js `>=22.18.0` (required by `@future-agi/omega-core`)
- `npm`
- `git`
- GitHub CLI (`gh`), authenticated to push and manage pull requests in the target repository
- `tirion` available on `PATH`

### Installation and Configuration

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and set values for the variables the code reads:

   - `SONAR_TOKEN`: Bearer token used by Scout and Gatekeeper for SonarQube API requests (required).
   - `SONAR_PROJECT_KEY`: SonarQube project key to query (required).
   - `SONAR_HOST_URL`: SonarQube base URL (defaults to `https://sonarcloud.io`).
   - `TARGET_REPO_URL`: Git URL cloned into `state.workDir` by Fixer (required).
   - `WORK_DIR`: Optional directory for target repository clones (defaults to `path.join(os.tmpdir(), 'nightcrew-work')`).
   - `NIGHTLY_HOURS`: Total runtime window for `--nightly` mode in hours (defaults to `7`).
   - `MAX_ISSUES_PER_CYCLE`: Maximum number of unprocessed issues attempted per cycle (defaults to `3`).
   - `MAX_ISSUES_TOTAL`: Maximum number of issues returned by Scout from SonarQube (defaults to `20`).
   - `CYCLE_PAUSE_MINUTES`: Pause between nightly cycles in minutes (defaults to `15`).

3. Run the typecheck, tests, or orchestrator:

   ```bash
   npx tsc --noEmit
   npm test
   npm run once
   npm run nightly
   ```

## Workflow Steps

1. **Scout** (`src/scout.ts`): Calls `${SONAR_HOST_URL}/api/issues/search?componentKeys=<SONAR_PROJECT_KEY>&severities=LOW&statuses=OPEN` with `Authorization: Bearer <SONAR_TOKEN>`, keeps single-file `LOW`-severity issues, and caps the list at `MAX_ISSUES_TOTAL` (default `20`).
2. **Fixer** (`src/fixer.ts`): Deletes `workDir` (`state.workDir`, defaulting to `path.join(os.tmpdir(), 'nightcrew-work')`) if it exists, clones `TARGET_REPO_URL` into `workDir`, checks out branch `nightcrew-<lowercase issue key>`, and runs `tirion` with `['--prompt', prompt, '--cd', workDir, '--prompt-permission-mode', 'auto-approve-ask', '--timeout', '900']`. Checks `git diff --quiet`; if unchanged it logs `no change produced` and returns `false`, otherwise it runs `git add -A` and `git commit -m <issue.message>` and returns `true`.
3. **Gatekeeper** (`src/gatekeeper.ts`): Runs `npm test` in `workDir`. If tests pass, pushes the branch to `origin`, creates a pull request with `gh pr create`, extracts the PR number after `/pull/`, and polls `/api/qualitygates/project_status` with `projectKey` and `pullRequest` every 30 seconds for up to 15 minutes using the Bearer token. Returns `{ success: true, prUrl }` on `OK`. On `ERROR`, runs `gh pr close <number> --comment "Quality gate failed"` and returns `{ success: false, error }`. If 15 minutes pass without `OK` or `ERROR`, leaves the PR open and returns `{ success: false, error: 'gate timed out' }`.
4. **Reporter** (`src/reporter.ts`): Writes `reports/morning-report.md` summarizing every entry in `state.results` and listing failures that need human review.

## How the Agents Hand Off

- **Outer loop and state (`src/index.ts`, `src/state.ts`)**: `executeWorkflow` loads `runs/checkpoint.json` if present, otherwise `runs/state.json`. When `state.step` is `IDLE`, `SCOUT`, `COMPLETED`, or `FAILED`, it runs `runScout()`, filters out keys already in `state.processedKeys`, slices to `MAX_ISSUES_PER_CYCLE` (default `3`), and saves the state. After each issue finishes, its key is appended to `state.processedKeys` and its outcome is appended to `state.results`, then persisted to `runs/checkpoint.json` and `runs/state.json`. When all queued issues for the cycle finish, `runReporter(state)` runs and `state.step` is set to `COMPLETED`.
- **Per-issue Omega workflow (`src/omega.ts`)**: For each issue, `src/index.ts` calls `runIssueThroughOmega(issue, state.workDir)`. It registers two tools in a `ToolRegistry` (`fix_issue` wrapping `runFixer`, and `verify_fix` wrapping `runGatekeeper`) and executes a `defineWorkflow` graph via `AgentWorkflowRunner` and `OmegaRuntime`:
  - `input` receives `{ issue, workDir }`.
  - `fix_issue` runs `runFixer(issue, workDir)` and outputs `{ fixed }`.
  - `verify_fix` reads `fixed` from `{{nodes.fix_issue.content.fixed}}`. When `fixed` is `false`, it returns `{ success: false, error: 'no change produced' }` without running `runGatekeeper`. When `fixed` is `true`, it calls `runGatekeeper(issue, workDir)` and outputs the gatekeeper result.
  - `output` reads `nodes.verify_fix.content` and returns it to `src/index.ts`.
  - On each `workflow.checkpointed` event, `checkpointSaver` writes `{ workflowRunId, checkpoint }` to `runs/omega-checkpoint.json.tmp` and renames it to `runs/omega-checkpoint.json`.
- **Nightly error handling**: `executeWorkflow` logs the error, persists `state.step = 'FAILED'`, and rethrows. In `--nightly` mode, `main()` catches the error, logs it via `logMessage`, waits `CYCLE_PAUSE_MINUTES` (capped to the remaining `NIGHTLY_HOURS` window), and continues to the next cycle. In single-run mode (`npm run once`), `main()` logs the error and exits with code `1`.

## Pull-the-Plug Test

1. Configure `.env` with valid SonarQube and target repository credentials, then start:

   ```bash
   npm run nightly
   ```

2. Wait until `runs/omega-checkpoint.json` has been written and the run is mid-issue (for example, while `verify_fix` is polling SonarQube after `fix_issue` has completed).
3. Kill the process (for example with `Ctrl+C` or terminating the Node process).
4. Without deleting `runs/`, restart:

   ```bash
   npm run nightly
   ```

5. Watch the logs in `runs/night-shift.log` (or stdout): `src/index.ts` loads `runs/checkpoint.json` at `step: "FIXER"` and calls `runIssueThroughOmega` for the unfinished issue. Because `runs/omega-checkpoint.json` contains a checkpoint whose `state.input.issue.key` matches the current issue key, `src/omega.ts` logs `Resuming Omega workflow from checkpoint for issue <key>` and calls `runner.resume(...)`, continuing from the saved checkpoint rather than restarting completed steps.

## Runtime Files

- `runs/state.json`: Latest persisted `WorkflowState` (including `processedKeys` and `results`).
- `runs/checkpoint.json`: Atomic outer-loop checkpoint.
- `runs/omega-checkpoint.json`: Atomic Omega workflow checkpoint for the active issue.
- `runs/night-shift.log`: Timestamped execution log.
- `WORK_DIR` (default `path.join(os.tmpdir(), 'nightcrew-work')`): Target repository clone directory overwritten on each `runFixer` call.
- `reports/morning-report.md`: Generated markdown summary report.
