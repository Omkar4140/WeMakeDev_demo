<div align="center">

# Tech Debt Night Crew

**Autonomous AI agents that fix SonarQube tech debt overnight while you sleep — built with Tirion, orchestrated by Omega, and verified by Vitest & SonarQube Cloud.**

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=Omkar4140_WeMakeDev_demo&metric=alert_status)](https://sonarcloud.io/project/overview?id=Omkar4140_WeMakeDev_demo)
[![Bugs](https://sonarcloud.io/api/project_badges/measure?project=Omkar4140_WeMakeDev_demo&metric=bugs)](https://sonarcloud.io/project/overview?id=Omkar4140_WeMakeDev_demo)
[![Vulnerabilities](https://sonarcloud.io/api/project_badges/measure?project=Omkar4140_WeMakeDev_demo&metric=vulnerabilities)](https://sonarcloud.io/project/overview?id=Omkar4140_WeMakeDev_demo)
[![Code Smells](https://sonarcloud.io/api/project_badges/measure?project=Omkar4140_WeMakeDev_demo&metric=code_smells)](https://sonarcloud.io/project/overview?id=Omkar4140_WeMakeDev_demo)
[![Duplicated Lines (%)](https://sonarcloud.io/api/project_badges/measure?project=Omkar4140_WeMakeDev_demo&metric=duplicated_lines_density)](https://sonarcloud.io/project/overview?id=Omkar4140_WeMakeDev_demo)

[![Live Dashboard](https://img.shields.io/badge/Live_Dashboard-GitHub_Pages-f59e0b?style=flat-square&logo=githubpages&logoColor=white)](https://omkar4140.github.io/WeMakeDev_demo/)
[![Demo Video](https://img.shields.io/badge/Demo_Video-YouTube-ef4444?style=flat-square&logo=youtube&logoColor=white)](https://youtu.be/SdeJSH79vIg)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.18.0-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](./LICENSE)

**[Live Dashboard](https://omkar4140.github.io/WeMakeDev_demo/)** · **[Watch Demo](https://youtu.be/SdeJSH79vIg)** · **[Overnight Run Log](./evidence/night-shift-final.log)** · **[Morning Report](./evidence/morning-report-final.md)** · **[Target Repo](https://github.com/Omkar4140/WeMakeDev_target)**

</div>

---

## Demo Video

<div align="center">

[![Tech Debt Night Crew — Fixing SonarQube Issues Overnight with Omega & Tirion](https://img.youtube.com/vi/SdeJSH79vIg/maxresdefault.jpg)](https://youtu.be/SdeJSH79vIg)

*Click the thumbnail to watch on YouTube (under 3 minutes) — covers the architecture, real CLI `Ctrl+C` resume, Tirion sessions, and the live interactive snapshot.*

</div>

---

## Overnight Results at a Glance

> **Honest run note:** Run 1 stopped after `~1h 58m` (suspected power cut). Run 2 resumed with all `processedKeys` intact and ran **`6h 47m` unattended** — **`8h 45m` combined** with zero duplicate pull requests.

| Metric | Result | Proof |
| :--- | :--- | :--- |
| **Unattended Run 2** | **`6h 47m`** (`407.1 min`, Cycles 1–9) | [night-shift-final.log](./evidence/night-shift-final.log) |
| **Combined Night Shift** | **`8h 45m`** (Run 1 `1h 58m` + Run 2 `6h 47m`) | [run1-interrupted.log](./evidence/run1-interrupted.log) · [night-shift-final.log](./evidence/night-shift-final.log) |
| **Issues Attempted** | **`12 / 12`** open backlog issues (+ 1 merged baseline PR `#2`) | [morning-report-final.md](./evidence/morning-report-final.md) |
| **Verified PRs Opened** | **`6`** (`#3`–`#8`, all **SonarQube PR Gate `OK`**) | [Target Repo PRs](https://github.com/Omkar4140/WeMakeDev_target/pulls) |
| **Safely Blocked / Skipped** | **`6`** (`3` Vitest failures + `3` no-change skips — **0 broken PRs pushed**) | [morning-report-final.md](./evidence/morning-report-final.md) |
| **Transient Poll Retries** | **`8`** survived (`5× HTTP 404`, `1× fetch failed`, `2× status=NONE`) | [night-shift-final.log](./evidence/night-shift-final.log) |
| **Exit-1 Recoveries** | **`2`** PRs recovered via working-tree check (`#5`, `#7`) | [night-shift-final.log](./evidence/night-shift-final.log) |
| **Orchestrator Quality Gate** | **`OK`** (`0` bugs, `0` vulns, `0` smells, `0` hotspots, `0.0%` dup) | [SonarCloud Overview](https://sonarcloud.io/project/overview?id=Omkar4140_WeMakeDev_demo) |
| **Tests & Typecheck** | `31/31` target Vitest · `4/4` demo Vitest · `0` `tsc` errors | `npm test` · `npx tsc --noEmit` |

---

## Architecture

Every open SonarQube issue runs through a durable `@future-agi/omega-core` workflow graph. **Omega** guarantees the shift survives restarts, **Tirion** writes surgical single-line patches in strict `fail-on-ask` mode, and **SonarQube Cloud + Vitest** block anything broken before it can merge.

```mermaid
flowchart LR
    SQ["SonarQube Cloud\n(Open Issues API)"] --> SC["Scout Agent\nsrc/scout.ts"]
    SC -->|"Prioritized backlog\n(skip processedKeys)"| OM["Omega Runtime\nsrc/omega.ts"]

    subgraph WF["Per-Issue Durable Workflow (agent workflow graph)"]
        direction LR
        IN["input"] --> FX["fix_issue\n(Fixer · src/fixer.ts)"]
        FX -->|"fixed: true/false"| VF["verify_fix\n(Gatekeeper · src/gatekeeper.ts)"]
        VF --> OUT["output"]
    end

    OM --> WF
    FX <-->|"tirion --prompt\n(Ollama qwen2.5:7b)"| TR["Tirion CLI\nFresh clone + diff fence"]
    VF --> VT{"npm test\n(Vitest)"}
    VT -->|"Pass"| PR["Push branch &\nopen GitHub PR"]
    PR --> QG{"Poll SonarQube\nPR Quality Gate"}
    QG -->|"OK"| OK["Keep PR open\nfor human review"]
    QG -->|"ERROR"| CL["Close PR with\nfailure comment"]
    VT -->|"Fail"| BL["Block push\n(0 broken PRs)"]
    WF -.->|"atomic temp + rename"| CP[("runs/omega-checkpoint.json\nruns/checkpoint.json")]
    OM --> RP["Reporter Agent\nsrc/reporter.ts"]
    RP --> MR["reports/morning-report.md"]
```

---

## Crash-Safe Resume (Pull-the-Plug Flow)

Both the outer loop (`src/state.ts`) and the inner Omega workflow (`src/omega.ts`) persist checkpoints atomically via write-temp-then-rename so a crash never corrupts state or duplicates already-processed PRs.

```mermaid
sequenceDiagram
    participant CLI as npm run nightly
    participant Outer as Outer Loop (checkpoint.json)
    participant Omega as Omega Runner (omega-checkpoint.json)
    participant Fix as Fixer (Tirion)
    participant Gate as Gatekeeper (Vitest + Sonar)

    CLI->>Outer: Load checkpoint / state
    Outer->>Outer: Skip completed processedKeys
    Outer->>Omega: runIssueThroughOmega(issue, workDir)
    Omega-->>Omega: Save checkpoint (after_superstep: input)
    Omega->>Fix: Run fix_issue
    Fix-->>Omega: { fixed: true }
    Omega-->>Omega: Save checkpoint (after_superstep: fix_issue)
    Note over CLI,Gate: Process killed (Ctrl+C / power cut)
    CLI->>Outer: Restart npm run nightly
    Outer->>Omega: Issue key matches saved checkpoint
    Omega->>Omega: runner.resume(...) — skip completed steps
    Omega->>Gate: Run verify_fix
    Gate-->>Outer: { success: true, prUrl }
    Outer-->>Outer: Append processedKeys & persist atomically
```

---

## How the Agents Work Together

| Role | File | Responsibility |
| :--- | :--- | :--- |
| **Scout** | [`src/scout.ts`](./src/scout.ts) | Queries `${SONAR_HOST_URL}/api/issues/search?componentKeys=<SONAR_PROJECT_KEY>&statuses=OPEN&ps=100`, keeps single-file issues with numeric line numbers, prioritizes `PREFERRED_RULES` (`S6861`, `S1481`, `S1128`, `S3504`, `S1854`), sorts remaining issues `INFO` → `BLOCKER`, and caps at `MAX_ISSUES_TOTAL` (default `20`). |
| **Omega Workflow** | [`src/omega.ts`](./src/omega.ts) | Wraps each issue in a `defineWorkflow` graph (`input → fix_issue → verify_fix → output`) via `AgentWorkflowRunner` + `OmegaRuntime`, checkpointing atomically to `runs/omega-checkpoint.json` on every `workflow.checkpointed` event. |
| **Fixer** | [`src/fixer.ts`](./src/fixer.ts) | Clones `TARGET_REPO_URL` fresh into `workDir`, creates branch `nightcrew-<lowercase key>`, runs `npm install --no-audit --no-fund`, and invokes `TIRION_BIN` (`--prompt`, `--cd`, `--prompt-permission-mode`, `--timeout 900`). Checks the working tree even on non-zero exits (other than `ENOENT`), enforces a `±2`-line diff fence around the reported line, and commits only clean, targeted edits. |
| **Gatekeeper** | [`src/gatekeeper.ts`](./src/gatekeeper.ts) | Runs `npm test` in `workDir`. Only on pass does it push the branch and open a PR with `gh pr create`, then polls `/api/qualitygates/project_status` every `30s` (up to `15m`). `OK` keeps the PR open; `ERROR` closes it with `"Quality gate failed"`; timeout leaves it open and flags `gate timed out`. |
| **Reporter** | [`src/reporter.ts`](./src/reporter.ts) | Writes `reports/morning-report.md` summarizing every attempted issue, opened PR URLs, and failures needing human attention. |
| **Outer Loop** | [`src/index.ts`](./src/index.ts) · [`src/state.ts`](./src/state.ts) | Runs single (`--once`) or scheduled (`--nightly`) cycles over `NIGHTLY_HOURS`, filters out `processedKeys`, catches cycle errors in nightly mode, and persists `runs/state.json` + `runs/checkpoint.json` atomically. |

---

## Full Overnight Issue Ledger

| # | Run / Cycle | Issue Key | File | Outcome | Notes |
| :---: | :---: | :--- | :--- | :--- | :--- |
| 1 | R1 · C1 | `AaKZOHGA3hb66CFtOIia` | `src/config.js` | [PR #3](https://github.com/Omkar4140/WeMakeDev_target/pull/3) · `QG OK` | `var` → `const` |
| 2 | R1 · C2 | `AaKZOHGA3hb66CFtOIib` | `src/config.js` | Skipped | `no change produced` (15m Tirion timeout) |
| 3 | R1 · C3 | `AaKZOHGA3hb66CFtOIic` | `src/config.js` | Blocked | `npm test` failed — never pushed |
| 4 | R1 · C4 | `AaKZOHGA3hb66CFtOIid` | `src/config.js` | [PR #4](https://github.com/Omkar4140/WeMakeDev_target/pull/4) · `QG OK` | `var` → `const` |
| 5 | R2 · C1 | `AaKZOHGA3hb66CFtOIie` | `src/config.js` | Skipped | `no change produced` |
| 6 | R2 · C2 | `AaKZOHGA3hb66CFtOIif` | `src/config.js` | [PR #5](https://github.com/Omkar4140/WeMakeDev_target/pull/5) · `QG OK` | Recovered valid diff after Tirion exit `1` |
| 7 | R2 · C3 | `AaKZOHGA3hb66CFtOIig` | `src/config.js` | [PR #6](https://github.com/Omkar4140/WeMakeDev_target/pull/6) · `QG OK` | `var` → `const` |
| 8 | R2 · C4 | `AaKZOHGA3hb66CFtOIih` | `src/config.js` | [PR #7](https://github.com/Omkar4140/WeMakeDev_target/pull/7) · `QG OK` | Recovered valid diff after Tirion exit `1` |
| 9 | R2 · C5 | `AaKZOHGA3hb66CFtOIii` | `src/config.js` | Skipped | Regex backtracking (`S8786`) — no change produced |
| 10 | R2 · C6 | `AaKZOHF13hb66CFtOIiX` | `src/products.js` | Blocked | Regex (`S8786`) — `npm test` failed |
| 11 | R2 · C7 | `AaKZOHF63hb66CFtOIiY` | `src/storage.js` | Blocked | Regex (`S8786`) — `npm test` failed (15m timeout) |
| 12 | R2 · C8 | `AaKZOHFo3hb66CFtOIiW` | `src/formatters.js` | [PR #8](https://github.com/Omkar4140/WeMakeDev_target/pull/8) · `QG OK` | Added `String.localeCompare` (`S2871`) |

*Baseline note: [PR #2](https://github.com/Omkar4140/WeMakeDev_target/pull/2) (`AaKZOHGA3hb66CFtOIiZ`) was merged before the overnight runs, bringing the original 13-issue SonarQube backlog down to the 12 open issues attempted above.*

---

## Quick Start

<details>
<summary><b>Prerequisites, Installation & Environment Variables</b> (click to expand)</summary>

### Prerequisites

- **Node.js `>=22.18.0`** (required by `@future-agi/omega-core`)
- **`npm`**
- **`git`** (and `GIT_BIN` pointing to the executable)
- **GitHub CLI (`gh`)**, authenticated to push and manage pull requests in the target repository (plus `GH_BIN` pointing to the executable)
- **`tirion`** (and `TIRION_BIN` pointing to the executable)

### Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and fill in the required variables:

   | Variable | Required | Default | Purpose |
   | :--- | :---: | :--- | :--- |
   | `SONAR_TOKEN` | Yes | — | Bearer token for SonarQube API requests |
   | `SONAR_PROJECT_KEY` | Yes | — | SonarQube project key to scan |
   | `SONAR_HOST_URL` | No | `https://sonarcloud.io` | SonarQube base URL |
   | `TARGET_REPO_URL` | Yes | — | Git URL cloned into `workDir` by Fixer |
   | `GIT_BIN` | Yes | — | Full path to `git` executable (`src/bins.ts`) |
   | `GH_BIN` | Yes | — | Full path to `gh` executable (`src/bins.ts`) |
   | `TIRION_BIN` | Yes | — | Full path to `tirion` executable (`src/bins.ts`) |
   | `WORK_DIR` | No | `<tmpdir>/nightcrew-work` | Target repo clone directory |
   | `NIGHTLY_HOURS` | No | `7` | Total runtime window for `--nightly` |
   | `MAX_ISSUES_PER_CYCLE` | No | `3` | Max unprocessed issues attempted per cycle |
   | `MAX_ISSUES_TOTAL` | No | `20` | Max issues selected by Scout |
   | `CYCLE_PAUSE_MINUTES` | No | `15` | Pause between nightly cycles |
   | `TIRION_PERMISSION_MODE` | No | `fail-on-ask` | Passed to `tirion --prompt-permission-mode` |
   | `PREFERRED_RULES` | No | `javascript:S6861,javascript:S1481,javascript:S1128,javascript:S3504,javascript:S1854` | Comma-separated SonarQube rules prioritized first |

   > Note: `src/gatekeeper.ts` uses `GIT_BIN`/`GH_BIN` for branch lookup and closing failed PRs, and invokes `git`/`gh` directly from `PATH` for `git push` and `gh pr create`, so `git` and `gh` should also be on `PATH`.

3. Run typecheck, tests, or the orchestrator:

   ```bash
   npx tsc --noEmit
   npm test
   npm run once
   npm run nightly
   ```

</details>

<details>
<summary><b>Pull-the-Plug Test Walkthrough & Runtime Files</b> (click to expand)</summary>

### Pull-the-Plug Test

1. Configure `.env` with valid SonarQube and target repo settings, then run:

   ```bash
   npm run nightly
   ```

2. Wait until `runs/omega-checkpoint.json` is written and an issue is in progress.
3. Kill the process (`Ctrl+C` or terminate Node).
4. Without deleting `runs/`, restart:

   ```bash
   npm run nightly
   ```

5. Check `runs/night-shift.log` (or stdout): `src/index.ts` loads `runs/checkpoint.json` at `step: "FIXER"`, skips `scout`, and `src/omega.ts` logs `Resuming Omega workflow from checkpoint for issue <key>` before calling `runner.resume(...)`.

### Runtime Files

- `runs/state.json` — latest persisted `WorkflowState` (`processedKeys`, `results`)
- `runs/checkpoint.json` — atomic outer-loop checkpoint
- `runs/omega-checkpoint.json` — atomic Omega workflow checkpoint for the active issue
- `runs/night-shift.log` — timestamped execution log
- `WORK_DIR` (default `<tmpdir>/nightcrew-work`) — fresh target repo clone per Fixer run
- `reports/morning-report.md` — generated markdown handover report

</details>

---

## Evidence & Links

- **Live interactive dashboard:** https://omkar4140.github.io/WeMakeDev_demo/ *(static GitHub Pages snapshot; "Run Tests" displays recorded results on Pages and runs live via the local dashboard server)*
- **Demo video (`< 3 min`):** https://youtu.be/SdeJSH79vIg
- **SonarCloud (orchestrator — `OK`):** https://sonarcloud.io/project/overview?id=Omkar4140_WeMakeDev_demo
- **Target repo (`inventory-tracker`):** https://github.com/Omkar4140/WeMakeDev_target · [SonarCloud backlog](https://sonarcloud.io/project/overview?id=Omkar4140_WeMakeDev_target)
- **Archived evidence:** [night-shift-final.log](./evidence/night-shift-final.log) · [morning-report-final.md](./evidence/morning-report-final.md) · [run1-interrupted.log](./evidence/run1-interrupted.log) · [morning-report.md](./evidence/morning-report.md)

---

## Field Notes: Tirion & Omega Feedback

<details>
<summary><b>What worked, what broke, and what we'd improve</b> (click to expand)</summary>

### Tirion

**What worked**
- Running headless via `tirion --prompt --cd <dir> --prompt-permission-mode fail-on-ask --timeout 900` made it easy to plug Tirion into an overnight pipeline like any other CLI tool.
- Ran completely locally on Ollama (`qwen2.5:7b`) at `$0` API cost and produced clean, single-line verified PRs (`#2`–`#8`), all passing Vitest and SonarQube PR quality gates.
- `read_slice` / `apply_patch` editing stayed surgical once guided by repo rules (`AGENTS.md`).

**What broke / workarounds**
- **Non-zero exits after valid edits:** Tirion exited with status `1` on 5 issues even when it had already written a valid patch. Checking the working tree (`git status` after `git reset --mixed`) instead of aborting blindly recovered 2 valid PRs (`#5` and `#7`).
- **Tool-argument errors with smaller local models:** `qwen2.5:7b` frequently passed unsupported args (such as `search` to `read_slice` or `sha256` to `apply_patch`), requiring explicit tool schemas in both `AGENTS.md` and every prompt.
- **Shell retry loops on Windows:** When Tirion ran `npm test` inside a temp clone, `esbuild` hit `EPERM` errors and the model suggested an elevated admin terminal. We disabled shell/test calls inside Fixer and moved verification to Gatekeeper.
- **Slow CPU offload & timeouts:** Tirion's default context window forced partial CPU offload on Ollama `qwen2.5:7b`, causing 2 issues to hit the 15-minute `--timeout 900` cap.
- **Workspace-relink warnings:** Re-cloning into the same temp path printed workspace-replacement warnings on every run.

**What's missing**
- Structured JSON result output / clearer exit codes for `--prompt` (no-change vs edited vs timeout vs tool error).
- A `--no-shell` / edit-only flag for headless pipelines where verification runs externally.
- Easy per-run Ollama `num_ctx` / profile configuration from the CLI to avoid accidental CPU fallback.

### Omega (`@future-agi/omega-core`)

**What worked**
- `defineWorkflow`, `AgentWorkflowRunner`, `OmegaRuntime`, and `ToolRegistry` gave us a clean, typed workflow graph (`input → fix_issue → verify_fix → output`) that unit-tests cleanly with mocked Fixer/Gatekeeper steps.
- `workflow.checkpointed` events fired reliably after each superstep, enabling atomic checkpoint saves and `runner.resume(...)` after `Ctrl+C` — proven across our CLI pull-the-plug test and `8h 45m` combined overnight runs (`1h 58m` + `6h 47m`) with zero orchestrator crashes and zero duplicate PRs.

**What broke / what's missing**
- **No durable tool journal by default:** Omega emits `OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT` (*"tool calls re-run on resume"*). Because checkpoints happen after each superstep, killing the process mid-`fix_issue` re-runs the tool call from scratch rather than resuming inside the step.
- **Persistence boilerplate:** We wrote our own atomic temp-file + rename saver/loader for `runs/omega-checkpoint.json`, plus a separate outer-loop `runs/checkpoint.json` for `processedKeys` across scheduled cycles.
- **Built-in scheduling, retries & observability:** We added our own nightly loop, retry handling for transient SonarQube `404`/`NONE`/fetch errors, a morning report generator, a Discord watcher, and a dashboard.
- **Docs & ergonomics:** More cookbook examples for wrapping external non-LLM CLI coding agents (like `tirion --prompt`) as durable `toolStep`s, plus a built-in graceful `SIGINT` flush helper, would make long unattended runs even smoother.

</details>

---

## Tools Used

- **Tirion** (Sonar) — primary coding agent used to build the project and invoked autonomously by Fixer to patch SonarQube issues.
- **Omega** (`@future-agi/omega-core`, `@future-agi/omega-memory`, `@future-agi/omega-sdk`) — durable per-issue workflow orchestration and checkpointing.
- **SonarQube Cloud** — issue discovery, PR quality gate verification, and live badges above.
- **Ollama (`qwen2.5:7b`)** — local model runtime used with Tirion during the overnight runs.
- **Vitest & TypeScript** — verification gates and unit tests.
- **Antigravity** (Google) — pre-submission audit, README/gitignore polish, and demo video timing adjustment. *(Add any other coding assistants used during development here.)*

---

## License

[MIT](./LICENSE) — built for the [WeMakeDevs Night Shift Hackathon](https://www.wemakedevs.org/hackathons/nightshift).
