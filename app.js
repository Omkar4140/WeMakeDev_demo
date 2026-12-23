/* Night Crew — OLED Amber Story + Live Telemetry Dashboard */

const state = {
  snapshot: null,
  staticMode: false,
  staticData: null,
  sseConnected: false,
  // Act 2: Overnight Replay
  runScope: 'all',        // 'all' | '1' | '2'
  replayIndex: null,      // index within scoped issues (null = final state)
  replayPlaying: false,
  replayTimer: null,
  replayPhase: 2,         // 0=Omega, 1=Tirion, 2=SonarQube
  // Act 4: Spotlight
  spotlightPr: 3,         // PR number for verified fix spotlight
  spotlightDiffMode: 'compare', // 'compare' | 'diff'
  spotlightCatchKey: 'AaKZOHGA3hb66CFtOIic',
  // Act 5: Morning Report
  reportSource: 'current', // 'current' | 'run1'
  reportView: 'briefing',  // 'briefing' | 'raw'
  // Act 6: Live Stack
  stackTab: 'github',      // 'github' | 'sonar' | 'discord' | 'omega'
  // Act 7: Explorer
  explorerTab: 'ledger',   // 'ledger' | 'logs' | 'flow'
  issueFilter: 'all',      // 'all' | 'pr_opened' | 'escaped' | 'test_failed' | 'no_change'
  issueSearch: '',
  logSource: 'full',       // 'full' | 'evidence'
  logFilter: 'all',        // 'all' | 'pr' | 'warn' | 'tirion' | 'discord'
  logSearch: '',
  evidenceLogData: null,
  selectedFlowNode: 'omega',
  expandedSuites: new Set(),
  runningTests: { all: false, target: false, demo: false, tsc: false },
  diffCache: new Map()
};

const FLOW_NODES = {
  sonar: {
    title: 'SonarQube Cloud',
    file: 'sonarcloud.io',
    desc: 'Feeds open issues with exact rule ID, severity, file, and line number to Scout — and later gates every opened pull request via /api/qualitygates/project_status.'
  },
  scout: {
    title: 'Scout Agent',
    file: 'src/scout.ts',
    desc: 'Prioritizes preferred safe rules (S6861, S1481, S1128, S3504, S1854) then lowest severity, filters out keys already in state.processedKeys, and slices to MAX_ISSUES_PER_CYCLE.'
  },
  omega: {
    title: 'Omega Durable Workflow',
    file: 'src/omega.ts · @future-agi/omega-core',
    desc: 'Runs every issue inside an AgentWorkflowRunner graph (input → fix_issue → verify_fix → output). Writes runs/omega-checkpoint.json atomically on every superstep so restarts resume instead of repeating work.'
  },
  fixer: {
    title: 'Fixer (Tirion)',
    file: 'src/fixer.ts',
    desc: 'Freshly clones TARGET_REPO_URL, checks out nightcrew-<key>, runs Tirion in fail-on-ask mode (15m cap) with exact target-line context, enforces a ±2-line diff fence, and recovers valid edits even if Tirion exits 1.'
  },
  gatekeeper: {
    title: 'Gatekeeper',
    file: 'src/gatekeeper.ts',
    desc: 'Runs npm test (Vitest) before pushing. Blocks PRs on test failure (caught OIic!), pushes & opens PR via gh CLI if green, then polls SonarQube QG every 30s — auto-closing on ERROR.'
  },
  github: {
    title: 'GitHub Pull Requests',
    file: 'Omkar4140/WeMakeDev_target',
    desc: 'Every passing fix lands as a clean, isolated single-line PR (+1/-1 on 1 file) left open for morning human review.'
  },
  reporter: {
    title: 'Reporter',
    file: 'src/reporter.ts',
    desc: 'Writes reports/morning-report.md summarizing every attempted issue, direct PR links, and a dedicated Human Intervention Needed section.'
  },
  discord: {
    title: 'Discord Watcher',
    file: 'notify-discord.mjs',
    desc: 'Sidecar script tailing runs/night-shift.log every 10s and forwarding 14 high-signal milestones (PR created, QG OK/ERROR, no change, Gatekeeper fail) with zero ping spam.'
  }
};

// Strict HTML escaping
function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDur(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, '0')}m`;
}

function fmtClock(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(11, 16) + 'Z';
}

function fmtStamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(5, 19) + 'Z';
}

function shortKey(k) {
  if (!k) return '—';
  return k.length > 10 ? '…' + k.slice(-6) : k;
}

function toast(msg) {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

function getScopedIssues() {
  const all = state.snapshot?.issues || [];
  if (state.runScope === 'all') return all;
  return all.filter((i) => String(i.runNumber) === state.runScope);
}

function outcomeTag(issue) {
  if (issue.outcome === 'in_progress') {
    return `<span class="tag amber">● RUNNING LIVE</span>`;
  }
  if (issue.outcome === 'pr_opened') {
    const label = issue.prState === 'MERGED'
      ? `PR #${issue.prNumber} MERGED`
      : issue.prNumber ? `PR #${issue.prNumber} · QG OK` : 'PR OPENED';
    return `<span class="tag ok">${esc(label)}</span>`;
  }
  if (issue.failureCategory === 'test_failed') {
    return `<span class="tag bad">BLOCKED · TEST FAIL</span>`;
  }
  if (issue.failureCategory === 'timeout_no_change') {
    return `<span class="tag amber">15M TIMEOUT</span>`;
  }
  return `<span class="tag amber">NO CHANGE</span>`;
}

function whatItDid(issue) {
  if (issue.outcome === 'in_progress') {
    return `Currently executing on ${issue.file || 'target repo'} — live updates stream in automatically.`;
  }
  if (issue.outcome === 'pr_opened') {
    const rec = issue.tirionExitStatus && issue.tirionExitStatus !== '0'
      ? ` (recovered from exit ${issue.tirionExitStatus})` : '';
    return `Fixed ${issue.file || 'src/config.js'}${rec} · Vitest & Sonar QG passed`;
  }
  if (issue.failureCategory === 'test_failed') {
    return 'Fixer edited code, but npm test failed — Gatekeeper blocked PR before push.';
  }
  if (issue.failureCategory === 'timeout_no_change') {
    return 'Hit the 15-minute Tirion cap with no diff produced — skipped cleanly.';
  }
  if (/regular expression|backtracking/i.test(issue.message || '')) {
    return 'Complex regex backtracking (S8786) — Tirion declined unsafe edit; escalated.';
  }
  return 'Tirion produced no working-tree change — safely flagged for human review.';
}

function renderDiffLines(diffText) {
  if (!diffText || !diffText.trim()) return `<div class="empty">No diff available.</div>`;
  return `<div class="diff-box">${diffText.split(/\r?\n/).map((line) => {
    let cls = 'ctx';
    if (line.startsWith('diff --git') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')) cls = 'hdr';
    else if (line.startsWith('@@')) cls = 'hunk';
    else if (line.startsWith('+')) cls = 'add';
    else if (line.startsWith('-')) cls = 'del';
    return `<div class="diff-line ${cls}">${esc(line || ' ')}</div>`;
  }).join('')}</div>`;
}

function extractBeforeAfter(diffText) {
  if (!diffText) return null;
  const befores = [];
  const afters = [];
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('-') && !line.startsWith('---')) befores.push(line.slice(1));
    if (line.startsWith('+') && !line.startsWith('+++')) afters.push(line.slice(1));
  }
  if (!befores.length || !afters.length) return null;
  return { before: befores.join('\n'), after: afters.join('\n'), multiLine: befores.length > 2 || afters.length > 2 };
}

async function ensureDiff(prNumber) {
  if (state.diffCache.has(prNumber)) return state.diffCache.get(prNumber);
  if (state.staticMode) {
    const cached = state.staticData?.diffs?.[String(prNumber)];
    if (cached !== undefined) {
      state.diffCache.set(prNumber, cached);
      return cached;
    }
    throw new Error('Diff not included in static snapshot.');
  }
  const res = await fetch(`/api/prs/${prNumber}/diff`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  state.diffCache.set(prNumber, data.diff || '');
  return data.diff || '';
}

function updateLivePill() {
  const pill = document.getElementById('livePill');
  const txt = document.getElementById('livePillText');
  pill.classList.remove('replay', 'offline');
  if (state.replayPlaying) {
    pill.classList.add('replay');
    txt.textContent = 'REPLAY';
  } else if (state.staticMode) {
    pill.classList.add('replay');
    txt.textContent = 'SNAPSHOT';
    pill.title = state.staticData?.builtAt
      ? `Static snapshot built ${state.staticData.builtAt}`
      : 'Static snapshot deployed on GitHub Pages';
  } else if (state.sseConnected) {
    txt.textContent = 'LIVE';
  } else {
    pill.classList.add('offline');
    txt.textContent = 'SYNCING';
  }
}

// ---------- ACT 1: HERO STRIP ----------
function renderHeroStrip() {
  const snap = state.snapshot;
  const el = document.getElementById('heroStrip');
  if (!snap || !el) return;
  const s = snap.summary;
  const mergedBaseline = (snap.prs || []).filter((p) => p.state === 'MERGED' && p.headRefName?.startsWith('nightcrew-')).length;
  const targetTests = snap.testResults?.target;
  el.innerHTML = `
    <div class="hero-stat">
      <div class="hero-stat-num text-amber">${s.prOpenedCount}</div>
      <div class="hero-stat-label">Verified PRs opened overnight${mergedBaseline ? ` (+${mergedBaseline} merged)` : ''}</div>
    </div>
    <div class="hero-stat">
      <div class="hero-stat-num">${s.escapedCount}</div>
      <div class="hero-stat-label">Safely caught &amp; left for human review</div>
    </div>
    <div class="hero-stat">
      <div class="hero-stat-num text-ok">${s.successRate}%</div>
      <div class="hero-stat-label">PR success rate (${s.tirionNonZeroSuccesses} recovered from exit 1)</div>
    </div>
    <div class="hero-stat">
      <div class="hero-stat-num">${targetTests ? `${targetTests.numPassedTests}/${targetTests.numTotalTests}` : `${s.openSonarCount ?? 12}`}</div>
      <div class="hero-stat-label">${targetTests ? 'Target Vitest tests passing live' : 'Open SonarQube issues tracked live'}</div>
    </div>
  `;
}

// ---------- ACT 2: OVERNIGHT REPLAY ----------
function stopReplayTimer() {
  if (state.replayTimer) clearInterval(state.replayTimer);
  state.replayTimer = null;
  state.replayPlaying = false;
  updateLivePill();
}

function startNightReplay() {
  const scoped = getScopedIssues();
  if (!scoped.length) return;
  stopReplayTimer();
  state.replayPlaying = true;
  if (state.replayIndex === null || state.replayIndex >= scoped.length - 1) {
    state.replayIndex = 0;
  }
  state.replayPhase = 0;
  updateLivePill();
  renderNight();

  state.replayTimer = setInterval(() => {
    const items = getScopedIssues();
    if (!items.length) return stopReplayTimer();
    const cur = items[state.replayIndex];
    if (state.replayPhase < 2) {
      // Skip gatekeeper phase visually if no change produced
      if (state.replayPhase === 1 && cur.failureCategory !== 'test_failed' && cur.outcome !== 'pr_opened') {
        state.replayPhase = 2;
      } else {
        state.replayPhase++;
      }
      renderNight();
      return;
    }
    if (state.replayIndex < items.length - 1) {
      state.replayIndex++;
      state.replayPhase = 0;
      renderNight();
    } else {
      stopReplayTimer();
      renderNight();
    }
  }, 850);
}

function renderNight() {
  const snap = state.snapshot;
  const el = document.getElementById('nightSection');
  if (!snap || !el) return;

  const scoped = getScopedIssues();
  const idx = state.replayIndex === null ? Math.max(0, scoped.length - 1) : Math.min(state.replayIndex, scoped.length - 1);
  const current = scoped[idx] || null;
  const passedSlice = scoped.slice(0, idx + 1);
  const prsSoFar = passedSlice.filter((i) => i.outcome === 'pr_opened').length;
  const runDurMs = state.runScope === 'all'
    ? snap.runs.reduce((a, r) => a + (r.durationMs || 0), 0)
    : (snap.runs.find((r) => String(r.runNumber) === state.runScope)?.durationMs || 0);

  const progressPct = scoped.length > 1 ? (idx / (scoped.length - 1)) * 100 : 100;

  // Relay states
  let omegaCls = '', tirionCls = '', sonarCls = '';
  if (current) {
    if (state.replayPlaying) {
      if (state.replayPhase === 0) omegaCls = 'active';
      else if (state.replayPhase === 1) { omegaCls = 'ok'; tirionCls = 'active'; }
      else {
        omegaCls = 'ok';
        tirionCls = current.fixerSucceeded ? 'ok' : 'active';
        sonarCls = current.outcome === 'pr_opened' ? 'ok' : current.failureCategory === 'test_failed' ? 'bad' : '';
      }
    } else {
      omegaCls = 'ok';
      tirionCls = current.fixerSucceeded ? 'ok' : '';
      sonarCls = current.outcome === 'pr_opened' ? 'ok' : current.failureCategory === 'test_failed' ? 'bad' : '';
    }
  }

  const run1 = snap.runs.find((r) => r.runNumber === 1);
  const showInterruptNote = run1?.interrupted && (state.runScope === 'all' || state.runScope === '1');

  el.innerHTML = `
    <div class="eyebrow">The overnight run</div>
    <div class="sec-head">
      <div>
        <h2 class="sec-title">Our two-run night.</h2>
        <p class="sec-sub">
          Omega picks and checkpoints each issue, Tirion edits one line, and SonarQube approves the pull request.
          Every glowing amber dot is a fix that passed tests and quality gate.
        </p>
      </div>
      <div class="run-switcher">
        <button class="pill-btn sm ${state.runScope === 'all' ? 'active' : 'ghost'}" data-run-scope="all">All runs (${snap.issues.length})</button>
        ${snap.runs.map((r) => `
          <button class="pill-btn sm ${state.runScope === String(r.runNumber) ? 'active' : 'ghost'}" data-run-scope="${r.runNumber}">
            Run ${r.runNumber}${r.cyclePauseMinutes ? ` · ${r.cyclePauseMinutes}m pause` : ''}${r.interrupted ? ' · ~2h' : ' · resumed'}
          </button>
        `).join('')}
      </div>
    </div>

    <div class="night-console">
      <div class="night-top">
        <div class="night-big-stat">
          <span class="night-big-num">${prsSoFar}</span>
          <span class="night-big-caption">
            PR${prsSoFar === 1 ? '' : 's'} opened in <strong style="color:var(--ink)">${esc(fmtDur(runDurMs))}</strong>
            <span class="mute">(${idx + 1} of ${scoped.length} attempted)</span>
          </span>
        </div>
        <button class="pill-btn ${state.replayPlaying ? 'ghost' : 'amber'}" id="btnPlayNight" type="button">
          ${state.replayPlaying ? '❚❚ Pause replay' : '▶ Replay shift'}
        </button>
      </div>

      <div class="relay-bar">
        <div class="relay-node ${omegaCls}">
          <div>
            <div class="relay-node-name">Omega</div>
            <div class="relay-node-role">plans &amp; checkpoints</div>
          </div>
          <span class="tag ${omegaCls === 'ok' ? 'ok' : omegaCls === 'active' ? 'amber' : ''}">${omegaCls === 'active' ? 'PLANNING' : omegaCls === 'ok' ? 'SAVED' : 'IDLE'}</span>
        </div>
        <div class="relay-node ${tirionCls}">
          <div>
            <div class="relay-node-name">Tirion</div>
            <div class="relay-node-role">writes single-line fix</div>
          </div>
          <span class="tag ${tirionCls === 'ok' ? 'ok' : tirionCls === 'active' ? 'amber' : ''}">${tirionCls === 'active' ? 'PATCHING' : tirionCls === 'ok' ? 'EDITED' : current && !current.fixerSucceeded ? 'NO DIFF' : 'IDLE'}</span>
        </div>
        <div class="relay-node ${sonarCls}">
          <div>
            <div class="relay-node-name">SonarQube</div>
            <div class="relay-node-role">Vitest + PR quality gate</div>
          </div>
          <span class="tag ${sonarCls === 'ok' ? 'ok' : sonarCls === 'bad' ? 'bad' : ''}">${sonarCls === 'ok' ? 'QG OK' : sonarCls === 'bad' ? 'BLOCKED' : 'SKIPPED'}</span>
        </div>
      </div>

      <div class="dot-track-wrap">
        <div class="dot-track-head">
          <div class="clock-readout">
            ${current ? `${esc(fmtStamp(current.startedAt))} → ${esc(fmtClock(current.endedAt))}` : 'No issues'}
          </div>
          <div class="mono faint" style="font-size:11.5px">Click any dot to step through or inspect</div>
        </div>

        <div class="dot-track">
          <div class="dot-progress" style="width:calc(${progressPct.toFixed(1)}% - 36px * ${(progressPct / 100).toFixed(3)})"></div>
          ${scoped.map((item, i) => {
            const kind = item.outcome === 'pr_opened' ? 'pr' : item.failureCategory === 'test_failed' ? 'test-fail' : 'no-change';
            const cls = `${i <= idx ? 'passed' : ''} ${kind} ${i === idx ? 'current' : ''}`;
            const label = item.outcome === 'in_progress' ? 'LIVE' : item.outcome === 'pr_opened' ? `PR #${item.prNumber}` : item.failureCategory === 'test_failed' ? 'FAIL' : 'SKIP';
            return `
              <button class="night-node ${cls}" type="button" data-night-idx="${i}" title="${esc(item.issueKey)} — ${esc(item.message)}">
                <span class="node-orb"></span>
                <span class="night-node-label">${esc(label)}</span>
              </button>
            `;
          }).join('')}
        </div>

        ${current ? `
          <div class="night-caption">
            <div style="min-width:0;flex:1">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
                <span class="mono" style="font-size:12.5px;font-weight:600">Run ${current.runNumber} · Cycle ${current.runCycle} · ${esc(shortKey(current.issueKey))}</span>
                ${current.rule ? `<span class="tag">${esc(current.rule)} · ${esc(current.severity || '')}</span>` : ''}
                ${outcomeTag(current)}
              </div>
              <div style="font-size:13.5px;color:var(--dim)">${esc(whatItDid(current))}</div>
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span class="mono mute" style="font-size:12px">${esc(fmtDur(current.totalDurationMs))}</span>
              <button class="pill-btn sm ghost" data-open-issue="${esc(current.issueKey)}" type="button">Inspect diff &amp; log →</button>
            </div>
          </div>
        ` : ''}

        <div class="night-controls">
          <div class="legend-row">
            <span><span class="legend-orb pr"></span>Verified PR opened</span>
            <span><span class="legend-orb skip"></span>Escaped / no change</span>
            <span><span class="legend-orb fail"></span>Blocked by Vitest</span>
          </div>
          <div style="display:flex;gap:8px">
            <button class="pill-btn sm ghost" id="btnNightPrev" type="button" ${idx <= 0 ? 'disabled' : ''}>← Prev</button>
            <button class="pill-btn sm ghost" id="btnNightNext" type="button" ${idx >= scoped.length - 1 ? 'disabled' : ''}>Next →</button>
          </div>
        </div>
      </div>

      ${showInterruptNote ? `
        <div class="note-line">
          <strong style="color:var(--amber)">Honest run note:</strong> Run 1 stopped after ~2h (README notes a probable power cut). Run 2 resumed with all processed keys preserved in <code>runs/checkpoint.json</code> — zero duplicate PRs opened.
          Both runs used <code>${esc(snap.config.targetModel || 'ollama:qwen2.5:7b')}</code>, <code>${esc(snap.config.maxIssuesPerCycle)}</code> issue per cycle, with a <code>30m</code> pause in Run 1 and <code>${esc(snap.config.cyclePauseMinutes)}m</code> pause in Run 2.
        </div>
      ` : ''}
    </div>
  `;

  el.querySelectorAll('[data-run-scope]').forEach((b) => b.addEventListener('click', () => {
    stopReplayTimer();
    state.runScope = b.dataset.runScope;
    state.replayIndex = null;
    renderNight();
  }));
  el.querySelectorAll('[data-night-idx]').forEach((b) => b.addEventListener('click', () => {
    stopReplayTimer();
    state.replayIndex = Number(b.dataset.nightIdx);
    state.replayPhase = 2;
    renderNight();
  }));
  document.getElementById('btnPlayNight')?.addEventListener('click', () => {
    if (state.replayPlaying) { stopReplayTimer(); renderNight(); }
    else startNightReplay();
  });
  document.getElementById('btnNightPrev')?.addEventListener('click', () => {
    stopReplayTimer();
    state.replayIndex = Math.max(0, idx - 1);
    renderNight();
  });
  document.getElementById('btnNightNext')?.addEventListener('click', () => {
    stopReplayTimer();
    state.replayIndex = Math.min(scoped.length - 1, idx + 1);
    renderNight();
  });
  bindCommonClicks(el);
}

// ---------- ACT 3: MEET THE CREW ----------
function renderCrew() {
  const snap = state.snapshot;
  const el = document.getElementById('crewSection');
  if (!snap || !el) return;
  const ck = snap.omegaCheckpoint?.checkpoint;
  const s = snap.summary;

  el.innerHTML = `
    <div class="eyebrow">The crew</div>
    <h2 class="sec-title">Three jobs. Zero shortcuts.</h2>
    <p class="sec-sub">Built to keep running safely when nobody is watching — and to stop immediately instead of guessing.</p>

    <div class="crew-grid" style="margin-top:34px">
      <div class="crew-card">
        <div class="crew-vendor">By Future AGI · src/omega.ts</div>
        <h3 class="crew-name">Omega</h3>
        <p class="crew-desc">
          Runs every issue through a durable <code>AgentWorkflowRunner</code> graph
          (<code>input → fix_issue → verify_fix → output</code>). Every superstep writes an atomic
          checkpoint via temp file + rename so a restart resumes mid-issue instead of starting over.
        </p>
        <div class="crew-proof">
          last run: ${esc(snap.omegaCheckpoint?.workflowRunId?.slice(0, 26) || '—')}…<br />
          phase: ${esc(ck?.phase || '—')} · superstep: ${esc(ck?.superstep ?? '—')} · ${esc((ck?.completedNodeIds || []).length)} nodes saved
        </div>
        <div class="crew-foot">
          <span>Pull-the-plug safe</span>
          <a href="#stack" data-jump-stack="omega">Inspect checkpoint →</a>
        </div>
      </div>

      <div class="crew-card">
        <div class="crew-vendor">By Sonar · src/fixer.ts</div>
        <h3 class="crew-name">Tirion</h3>
        <p class="crew-desc">
          Edits a fresh clone on branch <code>nightcrew-&lt;key&gt;</code> in strict
          <code>${esc(snap.config.permissionMode)}</code> mode — no shell, no test loops.
          A ±2-line diff fence reverts off-target edits, and working-tree checks even recover valid patches after exit 1.
        </p>
        <div class="crew-proof">
          model: ${esc(snap.config.targetModel || 'ollama:qwen2.5:7b')} · ${esc(snap.config.maxIssuesPerCycle)} issue/cycle · ${esc(snap.config.cyclePauseMinutes)}m pause<br />
          permission: ${esc(snap.config.permissionMode)} · recovered exit 1: ${s.tirionNonZeroSuccesses} PRs (#5 &amp; #7)
        </div>
        <div class="crew-foot">
          <span>Single-line discipline</span>
          <a href="#fix">See real diff →</a>
        </div>
      </div>

      <div class="crew-card">
        <div class="crew-vendor">By Sonar · src/scout.ts &amp; gatekeeper.ts</div>
        <h3 class="crew-name">SonarQube</h3>
        <p class="crew-desc">
          Finds open tech debt with exact file and line coordinates, then grades every opened pull request
          via polling every 30s. Transient <code>404</code>, <code>NONE</code>, or network drops retry automatically;
          <code>ERROR</code> closes the PR.
        </p>
        <div class="crew-proof">
          project: ${esc(snap.config.sonarProjectKey || 'WeMakeDev_target')}<br />
          ${s.openSonarCount ?? 12} open · ${s.transientQgRetries} transient poll retries survived
        </div>
        <div class="crew-foot">
          <span>No pass, no merge</span>
          <a href="#stack" data-jump-stack="sonar">View backlog →</a>
        </div>
      </div>
    </div>

    <div class="sidecar-strip">
      <div class="sidecar-item">
        <strong>Scout · Prioritized discovery</strong>
        <span>Targets preferred rules (<code>S6861, S1481, S1128, S3504, S1854</code>) first and skips processed keys.</span>
      </div>
      <div class="sidecar-item">
        <strong>Gatekeeper · Pre-PR Vitest fence</strong>
        <span>Runs the full target suite before pushing. Blocked <code>OIic</code> in 1.3s — zero broken PRs created.</span>
      </div>
      <div class="sidecar-item">
        <strong>Discord Watcher · Live ping sidecar</strong>
        <span><code>notify-discord.mjs</code> tails the log every 10s (${s.discordEventsCount} milestone lines captured).</span>
      </div>
    </div>
  `;

  el.querySelectorAll('[data-jump-stack]').forEach((a) => a.addEventListener('click', () => {
    state.stackTab = a.dataset.jumpStack;
    renderStack();
  }));
}

// ---------- ACT 4: ONE FIX & ONE CATCH ----------
async function renderFixSpotlight() {
  const snap = state.snapshot;
  const el = document.getElementById('fixSection');
  if (!snap || !el) return;

  const nightPrs = (snap.prs || [])
    .filter((p) => p.headRefName?.startsWith('nightcrew-'))
    .sort((a, b) => a.number - b.number);
  const selectedPr = nightPrs.find((p) => p.number === state.spotlightPr) || nightPrs[0];
  const matchedIssue = selectedPr
    ? snap.issues.find((i) => i.prNumber === selectedPr.number || selectedPr.headRefName?.toLowerCase().includes(i.issueKey.toLowerCase()))
    : null;

  const catchCandidates = snap.issues.filter((i) => i.outcome === 'escaped');
  const catchIssue = catchCandidates.find((i) => i.issueKey === state.spotlightCatchKey) || catchCandidates[0];

  // Start loading diff if missing
  let diffText = selectedPr ? state.diffCache.get(selectedPr.number) : '';
  if (selectedPr && diffText === undefined) {
    ensureDiff(selectedPr.number).then(() => renderFixSpotlight()).catch(() => {});
  }
  const ba = diffText ? extractBeforeAfter(diffText) : null;

  el.innerHTML = `
    <div class="eyebrow">Proof in one screen</div>
    <h2 class="sec-title">One clean fix. One safe catch.</h2>
    <p class="sec-sub">No hand-waving — inspect the exact single-line pull requests GitHub received alongside the exact mistakes our guardrails stopped.</p>

    <div class="spotlight-grid" style="margin-top:34px">
      <!-- Verified Fix Card -->
      <div class="spotlight-card fix">
        <div class="spotlight-head">
          <div>
            <span class="tag ok">${selectedPr?.state === 'MERGED' ? 'MERGED BASELINE' : 'VERIFIED FIX · QG OK'}</span>
            <h3 class="spotlight-title">${selectedPr ? `PR #${selectedPr.number}` : 'Pull Request'} · ${esc(matchedIssue?.file || 'src/config.js')}${matchedIssue?.line ? `:${matchedIssue.line}` : ''}</h3>
          </div>
          ${selectedPr ? `<a class="pill-btn sm ghost" href="${esc(selectedPr.url)}" target="_blank" rel="noopener">GitHub ↗</a>` : ''}
        </div>

        <div class="chips">
          ${nightPrs.map((p) => `
            <button class="pill-btn sm ${selectedPr?.number === p.number ? 'active' : 'ghost'}" data-spot-pr="${p.number}" type="button">
              #${p.number}${p.state === 'MERGED' ? ' ★' : ''}
            </button>
          `).join('')}
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <span class="mute" style="font-size:13px">${esc(matchedIssue?.rule || 'javascript:S6861')} · ${esc(matchedIssue?.severity || 'CRITICAL')}</span>
          <div class="chips">
            <button class="pill-btn sm ${state.spotlightDiffMode === 'compare' ? 'subtle' : 'ghost'}" data-diff-mode="compare" type="button">Before / After</button>
            <button class="pill-btn sm ${state.spotlightDiffMode === 'diff' ? 'subtle' : 'ghost'}" data-diff-mode="diff" type="button">Raw Diff</button>
          </div>
        </div>

        ${state.spotlightDiffMode === 'compare' && ba && !ba.multiLine ? `
          <div class="compare-box">
            <div class="code-line-card before"><small>Before</small>${esc(ba.before)}</div>
            <div class="code-line-card after"><small>After (Tirion)</small>${esc(ba.after)}</div>
          </div>
        ` : diffText ? renderDiffLines(diffText) : `<div class="empty"><span class="spinner"></span> Fetching live diff from GitHub…</div>`}

        ${matchedIssue?.qgPolls?.length ? `
          <div>
            <div class="drawer-label">SonarQube quality gate poll trace</div>
            <div class="poll-row">
              ${matchedIssue.qgPolls.map((p) => {
                const cls = p.result === 'status=OK' ? 'ok' : p.result === 'status=ERROR' ? 'err' : 'retry';
                return `<span class="poll-pill ${cls}">#${p.attempt} ${esc(p.result)}</span>`;
              }).join('')}
            </div>
          </div>
        ` : `<div class="callout ok" style="font-size:12.5px">Merged warm-up PR (${esc(selectedPr?.headRefName || '')}) — issue resolved and closed as FIXED in SonarQube Cloud.</div>`}

        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:auto;font-family:var(--font-mono);font-size:12px;color:var(--mute)">
          <span>+${selectedPr?.additions ?? 1} / -${selectedPr?.deletions ?? 1} · ${selectedPr?.changedFiles ?? 1} file · ${esc(fmtDur(matchedIssue?.totalDurationMs))}</span>
          ${matchedIssue ? `<button class="pill-btn sm ghost" data-open-issue="${esc(matchedIssue.issueKey)}" type="button">Full audit →</button>` : ''}
        </div>
      </div>

      <!-- Safe Catch Card -->
      <div class="spotlight-card catch">
        <div class="spotlight-head">
          <div>
            <span class="tag ${catchIssue?.failureCategory === 'test_failed' ? 'bad' : 'amber'}">
              ${catchIssue?.failureCategory === 'test_failed' ? 'CAUGHT BY GATEKEEPER' : 'SAFELY ESCALATED'}
            </span>
            <h3 class="spotlight-title">${esc(shortKey(catchIssue?.issueKey))} · ${esc(catchIssue?.file || 'src/config.js')}${catchIssue?.line ? `:${catchIssue.line}` : ''}</h3>
          </div>
          <span class="tag">${esc(catchIssue?.severity || '—')} · ${esc(catchIssue?.rule || '')}</span>
        </div>

        <div class="chips">
          ${catchCandidates.map((c) => {
            const label = c.failureCategory === 'test_failed'
              ? 'Test Fail'
              : c.failureCategory === 'timeout_no_change'
                ? '15m Timeout'
                : /regex/i.test(c.message || '') ? 'Regex (MAJOR)' : 'No Change';
            return `<button class="pill-btn sm ${catchIssue?.issueKey === c.issueKey ? 'active' : 'ghost'}" data-spot-catch="${esc(c.issueKey)}" type="button">${esc(label)}</button>`;
          }).join('')}
        </div>

        ${catchIssue ? `
          <div class="callout ${catchIssue.failureCategory === 'test_failed' ? 'bad' : 'amber'}">
            <strong>${esc(catchIssue.failureCategory === 'test_failed' ? 'Blocked before git push — zero broken PRs opened.' : 'Skipped cleanly — handed to human reviewer.')}</strong><br />
            ${esc(catchIssue.message)}
          </div>

          <div class="kv-grid">
            <div class="kv"><div class="kv-k">Fixer duration</div><div class="kv-v">${esc(fmtDur(catchIssue.fixerDurationMs))}</div></div>
            <div class="kv"><div class="kv-k">Tirion exit</div><div class="kv-v">${esc(catchIssue.tirionExitStatus ?? '—')}</div></div>
            <div class="kv"><div class="kv-k">npm test</div><div class="kv-v ${catchIssue.testsPassed === false ? 'text-bad' : 'mute'}">${catchIssue.testsPassed === false ? 'FAILED' : 'SKIPPED'}</div></div>
            <div class="kv"><div class="kv-k">PR created?</div><div class="kv-v text-amber">No</div></div>
          </div>

          <div class="code-pre" style="max-height:175px;font-size:11.5px">${esc((catchIssue.events || []).slice(-5).map((e) => `[${fmtClock(e.timestamp)}] ${e.message}`).join('\n'))}</div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:auto">
            <span class="mono mute" style="font-size:12px">${esc(whatItDid(catchIssue))}</span>
            <button class="pill-btn sm ghost" data-open-issue="${esc(catchIssue.issueKey)}" type="button">Inspect →</button>
          </div>
        ` : `<div class="empty">No escaped issues!</div>`}
      </div>
    </div>
  `;

  el.querySelectorAll('[data-spot-pr]').forEach((b) => b.addEventListener('click', () => {
    state.spotlightPr = Number(b.dataset.spotPr);
    renderFixSpotlight();
  }));
  el.querySelectorAll('[data-diff-mode]').forEach((b) => b.addEventListener('click', () => {
    state.spotlightDiffMode = b.dataset.diffMode;
    renderFixSpotlight();
  }));
  el.querySelectorAll('[data-spot-catch]').forEach((b) => b.addEventListener('click', () => {
    state.spotlightCatchKey = b.dataset.spotCatch;
    renderFixSpotlight();
  }));
  bindCommonClicks(el);
}

// ---------- ACT 5: MORNING REPORT ----------
function renderMorning() {
  const snap = state.snapshot;
  const el = document.getElementById('morningSection');
  if (!snap || !el) return;

  const rep = state.reportSource === 'run1' ? snap.reports.run1 : snap.reports.current;
  const issueMap = new Map(snap.issues.map((i) => [i.issueKey, i]));
  const items = state.reportSource === 'run1'
    ? snap.issues.filter((i) => i.runNumber === 1)
    : (snap.state?.results || []).map((r) => issueMap.get(r.issueKey) || {
        issueKey: r.issueKey,
        outcome: r.success ? 'pr_opened' : 'escaped',
        prUrl: r.prUrl,
        prNumber: r.prUrl ? Number((r.prUrl.match(/\/pull\/(\d+)/) || [])[1]) : null,
        failureReason: r.error,
        message: ''
      });

  const okItems = items.filter((i) => i.outcome === 'pr_opened');
  const failItems = items.filter((i) => i.outcome !== 'pr_opened');
  const totalRunMs = snap.runs.reduce((a, r) => a + (r.durationMs || 0), 0);

  el.innerHTML = `
    <div class="eyebrow">Good morning</div>
    <div class="morning-hero">
      <div>
        <h2 class="sec-title">You slept.<br />Here's what's waiting.</h2>
        <p class="sec-sub">
          <code>${esc(rep.path)}</code> updates live as Reporter finishes every cycle —
          showing exactly which PRs are ready to review and which items need a human eye.
        </p>
      </div>
      <div style="text-align:right">
        <div class="morning-metric">${esc(fmtDur(totalRunMs))}</div>
        <div class="mute" style="font-size:14px;margin-top:6px">
          ${okItems.length} PRs ready · ${failItems.length} flagged · ${esc(fmtDur(snap.summary.totalActiveMs))} active agent time
        </div>
      </div>
    </div>

    <div class="toolbar">
      <div class="chips">
        <button class="pill-btn sm ${state.reportSource === 'current' ? 'active' : 'ghost'}" data-rep-src="current">Current (Cumulative)</button>
        <button class="pill-btn sm ${state.reportSource === 'run1' ? 'active' : 'ghost'}" data-rep-src="run1">Run 1 (Evidence)</button>
      </div>
      <div class="chips">
        <button class="pill-btn sm ${state.reportView === 'briefing' ? 'active' : 'ghost'}" data-rep-view="briefing">Briefing</button>
        <button class="pill-btn sm ${state.reportView === 'raw' ? 'active' : 'ghost'}" data-rep-view="raw">Raw Markdown</button>
        <button class="pill-btn sm ghost" id="btnCopyMd" type="button">Copy MD</button>
      </div>
    </div>

    ${state.reportView === 'raw' ? `
      <pre class="code-pre" style="max-height:500px">${esc(rep.markdown || 'Report file is empty.')}</pre>
    ` : `
      <div class="morning-grid">
        <div class="panel">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
            <h3 style="margin:0;font-family:var(--font-head);font-size:20px">Ready for review (${okItems.length})</h3>
            <span class="tag ok">ALL QG OK</span>
          </div>
          <div class="report-list">
            ${okItems.map((i) => `
              <div class="report-row" data-open-issue="${esc(i.issueKey)}">
                <div class="report-row-left">
                  <div class="report-row-title">
                    <span class="mono">${esc(shortKey(i.issueKey))}</span>
                    ${i.severity ? `<span class="tag">${esc(i.severity)}</span>` : ''}
                    ${i.tirionExitStatus && i.tirionExitStatus !== '0' ? `<span class="tag amber">exit-1 recovered</span>` : ''}
                  </div>
                  <div class="report-row-sub">${esc(i.file || 'src/config.js')}${i.line ? `:${i.line}` : ''} · ${esc(i.message || 'Verified fix')}</div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
                  <span class="mono faint" style="font-size:11.5px">${esc(fmtDur(i.totalDurationMs))}</span>
                  ${i.prUrl ? `<a class="tag ok" href="${esc(i.prUrl)}" target="_blank" rel="noopener" data-stop="1">PR #${i.prNumber} ↗</a>` : ''}
                </div>
              </div>
            `).join('') || `<div class="empty">No PRs in this report.</div>`}
          </div>
        </div>

        <div class="panel">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
            <h3 style="margin:0;font-family:var(--font-head);font-size:20px">Needs your eye (${failItems.length})</h3>
            <span class="tag amber">ZERO BROKEN PRs</span>
          </div>
          <div class="report-list">
            ${failItems.map((i) => `
              <div class="report-row" data-open-issue="${esc(i.issueKey)}">
                <div class="report-row-left">
                  <div class="report-row-title">
                    <span class="mono">${esc(shortKey(i.issueKey))}</span>
                    ${i.severity ? `<span class="tag">${esc(i.severity)}</span>` : ''}
                  </div>
                  <div class="report-row-sub">${esc(i.failureReason || whatItDid(i))}</div>
                </div>
                ${outcomeTag(i)}
              </div>
            `).join('') || `<div class="callout ok">All issues succeeded!</div>`}
          </div>
        </div>
      </div>
    `}
  `;

  el.querySelectorAll('[data-rep-src]').forEach((b) => b.addEventListener('click', () => { state.reportSource = b.dataset.repSrc; renderMorning(); }));
  el.querySelectorAll('[data-rep-view]').forEach((b) => b.addEventListener('click', () => { state.reportView = b.dataset.repView; renderMorning(); }));
  document.getElementById('btnCopyMd')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(rep.markdown || ''); toast('Copied morning-report.md'); }
    catch { toast('Clipboard copy blocked'); }
  });
  bindCommonClicks(el);
}

// ---------- ACT 6: LIVE STACK (REAL INTEGRATIONS) ----------
function renderStack() {
  const snap = state.snapshot;
  const el = document.getElementById('stackSection');
  if (!snap || !el) return;

  const prs = snap.prs || [];
  const sonarIssues = snap.sonar?.issues || [];
  const discordLogs = (snap.logs || []).filter((l) => l.isDiscordAlert);
  const ck = snap.omegaCheckpoint?.checkpoint;

  let body = '';
  if (state.stackTab === 'github') {
    body = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>PR</th><th>State</th><th>Title</th><th>Branch</th><th>Diff</th><th>Created</th></tr>
          </thead>
          <tbody>
            ${prs.map((p) => `
              <tr class="clickable" data-open-pr="${p.number}">
                <td class="mono" style="color:var(--ink);font-weight:600">#${p.number}</td>
                <td><span class="tag ${p.state === 'MERGED' ? 'amber' : p.state === 'OPEN' ? 'ok' : ''}">${esc(p.state)}</span></td>
                <td style="max-width:390px">${esc(p.title)}</td>
                <td class="mono faint" style="font-size:11.5px">${esc(p.headRefName)}</td>
                <td class="mono" style="font-size:12px;white-space:nowrap"><span class="text-ok">+${p.additions}</span> / <span class="text-bad">-${p.deletions}</span></td>
                <td class="mono faint" style="font-size:11.5px;white-space:nowrap">${esc(fmtStamp(p.createdAt))}</td>
              </tr>
            `).join('') || `<tr><td colspan="6" class="empty">No PRs fetched yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
  } else if (state.stackTab === 'sonar') {
    const attemptMap = new Map(snap.issues.map((i) => [i.issueKey, i]));
    const prByBranch = new Map(prs.map((p) => [(p.headRefName || '').toLowerCase(), p]));
    body = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Key</th><th>Severity / Rule</th><th>Location</th><th>Message</th><th>Sonar</th><th>Night Crew</th></tr>
          </thead>
          <tbody>
            ${sonarIssues.map((si) => {
              const attempt = attemptMap.get(si.key);
              const pr = prByBranch.get(`nightcrew-${(si.key || '').toLowerCase()}`);
              const status = attempt
                ? outcomeTag(attempt)
                : pr ? `<span class="tag amber">PR #${pr.number} ${esc(pr.state)}</span>`
                : `<span class="tag">QUEUED · UNTOUCHED</span>`;
              const attr = attempt ? `class="clickable" data-open-issue="${esc(attempt.issueKey)}"` : pr ? `class="clickable" data-open-pr="${pr.number}"` : '';
              return `
                <tr ${attr}>
                  <td class="mono">${esc(shortKey(si.key))}</td>
                  <td>
                    <span class="tag ${si.severity === 'CRITICAL' || si.severity === 'MAJOR' ? 'amber' : ''}">${esc(si.severity)}</span>
                    <div class="mono faint" style="font-size:10.5px;margin-top:3px">${esc(si.rule)}</div>
                  </td>
                  <td class="mono" style="font-size:11.5px">${esc(si.file || '—')}${si.line ? `:${si.line}` : ''}</td>
                  <td style="max-width:340px">${esc(si.message)}</td>
                  <td><span class="tag ${si.status === 'OPEN' ? '' : 'ok'}">${esc(si.status)}</span></td>
                  <td>${status}</td>
                </tr>
              `;
            }).join('') || `<tr><td colspan="6" class="empty">SonarQube backlog not loaded yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
  } else if (state.stackTab === 'discord') {
    body = `
      <p class="mute" style="margin:0 0 14px;font-size:13.5px">
        Exact lines from <code>runs/night-shift.log</code> matched by <code>notify-discord.mjs</code> (${snap.config.discordConfigured ? 'webhook configured in .env' : 'webhook not set'}).
      </p>
      <div class="log-box" style="max-height:380px">
        ${discordLogs.map((l) => `
          <div class="log-row discord">
            <span class="log-ts">${esc(fmtStamp(l.timestamp))}</span>
            <span class="log-lvl lvl-${esc(l.level)}">★ alert</span>
            <span class="log-msg">${esc(l.message)}</span>
          </div>
        `).join('') || `<div class="empty">No Discord alert lines yet.</div>`}
      </div>
    `;
  } else {
    const steps = ck?.state?.steps || [];
    body = `
      <div class="kv-grid" style="margin-bottom:16px">
        <div class="kv"><div class="kv-k">model</div><div class="kv-v" style="font-size:11.5px">${esc(snap.config.targetModel || 'ollama:qwen2.5:7b')}</div></div>
        <div class="kv"><div class="kv-k">issues / cycle</div><div class="kv-v">${esc(snap.config.maxIssuesPerCycle)}</div></div>
        <div class="kv"><div class="kv-k">cycle pause</div><div class="kv-v">${esc(snap.config.cyclePauseMinutes)}m <span class="faint" style="font-size:10.5px">(R1: 30m)</span></div></div>
        <div class="kv"><div class="kv-k">phase / step</div><div class="kv-v text-ok">${esc(ck?.phase || '—')} · S${esc(ck?.superstep ?? '—')}</div></div>
      </div>
      <div class="step-list" style="margin-bottom:16px">
        ${steps.map((st) => {
          const dur = st.output?.metadata?.durationMs ?? (st.endedAt && st.startedAt ? Date.parse(st.endedAt) - Date.parse(st.startedAt) : null);
          const summary = st.nodeId === 'fix_issue'
            ? `fixed=${st.output?.content?.fixed}`
            : st.nodeId === 'verify_fix'
              ? `success=${st.output?.content?.success}${st.output?.content?.error ? ` (${st.output.content.error})` : ''}`
              : st.nodeId === 'output' ? JSON.stringify(st.output) : `issue=${shortKey(st.input?.issue?.key)}`;
          return `
            <div class="step-item">
              <span class="text-ok">S${st.superstep} · ${esc(st.nodeId)}</span>
              <span class="mute" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(summary)}</span>
              <span class="text-amber">${esc(fmtDur(dur))}</span>
            </div>
          `;
        }).join('')}
      </div>
      <div class="drawer-label">Outer-loop state (runs/checkpoint.json)</div>
      <pre class="code-pre" style="max-height:240px">${esc(JSON.stringify(snap.state, null, 2))}</pre>
    `;
  }

  el.innerHTML = `
    <div class="eyebrow">Every surface stays in sync</div>
    <h2 class="sec-title">Nobody has to update a ticket.</h2>
    <p class="sec-sub">Switch between the live systems this repo actually touches — GitHub PRs, SonarQube Cloud, Discord alerts, and Omega's atomic checkpoint.</p>

    <div class="stack-tabs" style="margin-top:28px">
      <button class="stack-tab ${state.stackTab === 'github' ? 'active' : ''}" data-stack-tab="github">GitHub PRs <span class="count">${prs.length}</span></button>
      <button class="stack-tab ${state.stackTab === 'sonar' ? 'active' : ''}" data-stack-tab="sonar">SonarQube Cloud <span class="count">${sonarIssues.length}</span></button>
      <button class="stack-tab ${state.stackTab === 'discord' ? 'active' : ''}" data-stack-tab="discord">Discord Alerts <span class="count">${discordLogs.length}</span></button>
      <button class="stack-tab ${state.stackTab === 'omega' ? 'active' : ''}" data-stack-tab="omega">Omega Checkpoint</button>
    </div>

    <div class="panel">${body}</div>
  `;

  el.querySelectorAll('[data-stack-tab]').forEach((b) => b.addEventListener('click', () => { state.stackTab = b.dataset.stackTab; renderStack(); }));
  bindCommonClicks(el);
}

// ---------- ACT 7: CHECK IT YOURSELF (LIVE EXPLORER) ----------
function renderSuiteCol(res, key, title) {
  const busy = state.runningTests[key] || state.runningTests.all;
  if (busy) return `<div class="panel"><div class="empty"><span class="spinner"></span> Running ${esc(title)}…</div></div>`;
  if (!res) {
    return `
      <div class="panel">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <strong style="font-size:14.5px">${esc(title)}</strong>
          ${state.staticMode ? `<span class="tag">SNAPSHOT</span>` : `<button class="pill-btn sm ghost" data-run-scope-test="${key}" type="button">Run</button>`}
        </div>
        <div class="empty" style="padding:18px 8px">${state.staticMode ? 'Run results not included in this snapshot.' : 'Click <strong>Run All Checks</strong> above to execute Vitest live.'}</div>
      </div>
    `;
  }
  return `
    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <strong style="font-size:14.5px">${esc(title)}</strong>
          <span class="tag ${res.success ? 'ok' : 'bad'}">${res.numPassedTests}/${res.numTotalTests} passing</span>
          <span class="mono faint" style="font-size:11px">${esc(fmtDur(res.durationMs))}</span>
        </div>
        ${state.staticMode
          ? `<span class="mono faint" style="font-size:11px">Captured ${esc(fmtClock(res.ranAt))}</span>`
          : `<button class="pill-btn sm ghost" data-run-scope-test="${key}" type="button">Re-run</button>`}
      </div>
      ${(res.suites || []).map((s) => {
        const sk = `${key}:${s.file}`;
        const exp = state.expandedSuites.has(sk);
        return `
          <div class="suite-card">
            <div class="suite-head" data-toggle-suite="${esc(sk)}">
              <span class="mono">${s.status === 'passed' ? '✓' : '✕'} ${esc(s.file)}</span>
              <span class="mono mute" style="font-size:11.5px">${s.passed} pass · ${esc(fmtDur(s.durationMs))} ${exp ? '▾' : '▸'}</span>
            </div>
            ${exp ? `
              <div class="suite-body">
                ${s.tests.map((t) => `
                  <div class="test-line"><span>${t.status === 'passed' ? '✓' : '✕'} ${esc(t.title)}</span><span class="mono faint">${esc(fmtDur(t.durationMs))}</span></div>
                `).join('')}
              </div>
            ` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderFlowSvg() {
  const sel = state.selectedFlowNode;
  const nCls = (id) => `pipe-node ${sel === id ? 'selected' : ''}`;
  const info = FLOW_NODES[sel] || FLOW_NODES.omega;
  return `
    <div class="pipe-wrap">
      <svg class="pipe-svg" viewBox="0 0 1000 220" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <marker id="arr" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
            <polygon points="0 0, 8 3, 0 6" fill="#52525b" />
          </marker>
        </defs>
        <rect x="308" y="14" width="368" height="142" rx="16" fill="rgba(255,179,64,0.04)" stroke="rgba(255,179,64,0.35)" stroke-dasharray="6 4" stroke-width="1.4" />
        <text x="326" y="34" fill="#ffb340" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="600">OMEGA DURABLE GRAPH · atomic checkpointing</text>

        <path d="M148 88 L178 88" stroke="#52525b" stroke-width="1.8" fill="none" marker-end="url(#arr)" />
        <path d="M294 88 L328 88" stroke="#52525b" stroke-width="1.8" fill="none" marker-end="url(#arr)" />
        <path d="M476 88 L508 88" stroke="#52525b" stroke-width="1.8" fill="none" marker-end="url(#arr)" />
        <path d="M658 76 L706 60" stroke="#30d158" stroke-width="1.8" fill="none" marker-end="url(#arr)" />
        <path d="M658 102 L706 118" stroke="#ffb340" stroke-width="1.8" fill="none" marker-end="url(#arr)" />
        <path d="M492 156 L492 184 L706 184" stroke="#52525b" stroke-width="1.5" stroke-dasharray="4 4" fill="none" marker-end="url(#arr)" />

        <g class="${nCls('sonar')}" data-flow="sonar">
          <rect x="14" y="54" width="132" height="68" rx="12" fill="#111112" stroke="#3a3a3f" stroke-width="1.5" />
          <text x="80" y="83" text-anchor="middle" fill="#f5f5f7" font-family="Funnel Display, sans-serif" font-size="13" font-weight="700">SonarQube</text>
          <text x="80" y="102" text-anchor="middle" fill="#8e8e93" font-family="JetBrains Mono, monospace" font-size="10">open issues</text>
        </g>
        <g class="${nCls('scout')}" data-flow="scout">
          <rect x="180" y="54" width="112" height="68" rx="12" fill="#111112" stroke="#3a3a3f" stroke-width="1.5" />
          <text x="236" y="83" text-anchor="middle" fill="#f5f5f7" font-family="Funnel Display, sans-serif" font-size="13" font-weight="700">Scout</text>
          <text x="236" y="102" text-anchor="middle" fill="#8e8e93" font-family="JetBrains Mono, monospace" font-size="10">src/scout.ts</text>
        </g>
        <g class="${nCls('fixer')}" data-flow="fixer">
          <rect x="330" y="54" width="144" height="68" rx="12" fill="#161617" stroke="rgba(255,179,64,0.45)" stroke-width="1.5" />
          <text x="402" y="83" text-anchor="middle" fill="#ffb340" font-family="Funnel Display, sans-serif" font-size="13" font-weight="700">Fixer (Tirion)</text>
          <text x="402" y="102" text-anchor="middle" fill="#9a9aa0" font-family="JetBrains Mono, monospace" font-size="10">±2 line · no shell</text>
        </g>
        <g class="${nCls('gatekeeper')}" data-flow="gatekeeper">
          <rect x="510" y="54" width="146" height="68" rx="12" fill="#161617" stroke="rgba(48,209,88,0.45)" stroke-width="1.5" />
          <text x="583" y="83" text-anchor="middle" fill="#30d158" font-family="Funnel Display, sans-serif" font-size="13" font-weight="700">Gatekeeper</text>
          <text x="583" y="102" text-anchor="middle" fill="#9a9aa0" font-family="JetBrains Mono, monospace" font-size="10">Vitest → gh → QG</text>
        </g>
        <g class="${nCls('github')}" data-flow="github">
          <rect x="708" y="28" width="176" height="54" rx="12" fill="#0d1710" stroke="rgba(48,209,88,0.45)" stroke-width="1.5" />
          <text x="796" y="52" text-anchor="middle" fill="#f5f5f7" font-family="Funnel Display, sans-serif" font-size="13" font-weight="700">GitHub PRs</text>
          <text x="796" y="69" text-anchor="middle" fill="#30d158" font-family="JetBrains Mono, monospace" font-size="10">open for morning review</text>
        </g>
        <g class="${nCls('reporter')}" data-flow="reporter">
          <rect x="708" y="96" width="176" height="54" rx="12" fill="#141416" stroke="rgba(255,179,64,0.38)" stroke-width="1.5" />
          <text x="796" y="120" text-anchor="middle" fill="#f5f5f7" font-family="Funnel Display, sans-serif" font-size="13" font-weight="700">Reporter</text>
          <text x="796" y="137" text-anchor="middle" fill="#ffb340" font-family="JetBrains Mono, monospace" font-size="10">morning-report.md</text>
        </g>
        <g class="${nCls('discord')}" data-flow="discord">
          <rect x="708" y="162" width="176" height="44" rx="11" fill="#111112" stroke="#3a3a3f" stroke-width="1.4" />
          <text x="796" y="189" text-anchor="middle" fill="#c7c7cc" font-family="JetBrains Mono, monospace" font-size="11">Discord Watcher (10s)</text>
        </g>
      </svg>
    </div>
    <div class="callout amber" style="margin-top:14px">
      <strong>${esc(info.title)}</strong> <span class="mono" style="opacity:.75">(${esc(info.file)})</span><br />
      ${esc(info.desc)}
    </div>
  `;
}

function renderExplorer() {
  const snap = state.snapshot;
  const el = document.getElementById('explorerSection');
  if (!snap || !el) return;

  const tr = snap.testResults || {};
  let inner = '';

  if (state.explorerTab === 'ledger') {
    const q = state.issueSearch.trim().toLowerCase();
    const list = snap.issues.filter((i) => {
      if (state.issueFilter === 'pr_opened' && i.outcome !== 'pr_opened') return false;
      if (state.issueFilter === 'escaped' && i.outcome !== 'escaped') return false;
      if (state.issueFilter === 'test_failed' && i.failureCategory !== 'test_failed') return false;
      if (state.issueFilter === 'no_change' && !['no_change', 'timeout_no_change'].includes(i.failureCategory)) return false;
      if (q && !`${i.issueKey} ${i.file} ${i.rule} ${i.message} ${i.failureReason || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    inner = `
      <div class="toolbar">
        <div class="chips">
          <button class="pill-btn sm ${state.issueFilter === 'all' ? 'active' : 'ghost'}" data-if="all">All (${snap.summary.totalAttempted})</button>
          <button class="pill-btn sm ${state.issueFilter === 'pr_opened' ? 'active' : 'ghost'}" data-if="pr_opened">PR Opened (${snap.summary.prOpenedCount})</button>
          <button class="pill-btn sm ${state.issueFilter === 'escaped' ? 'active' : 'ghost'}" data-if="escaped">Escaped (${snap.summary.escapedCount})</button>
          <button class="pill-btn sm ${state.issueFilter === 'test_failed' ? 'active' : 'ghost'}" data-if="test_failed">Test Fail (${snap.summary.testFailedCount})</button>
          <button class="pill-btn sm ${state.issueFilter === 'no_change' ? 'active' : 'ghost'}" data-if="no_change">No Change (${snap.summary.noChangeCount})</button>
        </div>
        <input class="input" id="ledgerSearch" type="search" placeholder="Search key, file, rule…" value="${esc(state.issueSearch)}" />
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>#</th><th>Run</th><th>Issue</th><th>Location &amp; Rule</th><th>Outcome</th><th>What it actually did</th><th>Time</th></tr></thead>
          <tbody>
            ${list.map((i) => `
              <tr class="clickable" data-open-issue="${esc(i.issueKey)}">
                <td class="mono faint">${i.order}</td>
                <td class="mono" style="font-size:11.5px">R${i.runNumber}·C${i.runCycle}</td>
                <td class="mono" style="color:var(--ink);font-weight:600">${esc(shortKey(i.issueKey))}</td>
                <td class="mono" style="font-size:11.5px">${esc(i.file || 'src/config.js')}${i.line ? `:${i.line}` : ''}<div class="faint">${esc(i.rule || '')}</div></td>
                <td>${outcomeTag(i)}</td>
                <td style="max-width:340px;font-size:12.5px">${esc(whatItDid(i))}</td>
                <td class="mono faint" style="font-size:12px;white-space:nowrap">${esc(fmtDur(i.totalDurationMs))}</td>
              </tr>
            `).join('') || `<tr><td colspan="7" class="empty">No matching issues.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
  } else if (state.explorerTab === 'logs') {
    if (state.logSource === 'evidence' && !state.evidenceLogData) {
      if (state.staticMode && state.staticData?.evidenceLog) {
        state.evidenceLogData = state.staticData.evidenceLog;
      } else {
        fetch('/api/evidence-log').then((r) => r.json()).then((d) => { state.evidenceLogData = d; renderExplorer(); }).catch(() => {});
      }
    }
    const rawLines = state.logSource === 'evidence' ? (state.evidenceLogData?.entries || []) : (snap.logs || []);
    const q = state.logSearch.trim().toLowerCase();
    const lines = rawLines.filter((l) => {
      if (state.logFilter === 'pr' && !['pr', 'success'].includes(l.level) && !l.message.includes('quality gate')) return false;
      if (state.logFilter === 'warn' && !['error', 'warn'].includes(l.level)) return false;
      if (state.logFilter === 'tirion' && !/tirion|fixer|no change/i.test(l.message)) return false;
      if (state.logFilter === 'discord' && !l.isDiscordAlert) return false;
      if (q && !`${l.timestamp} ${l.message}`.toLowerCase().includes(q)) return false;
      return true;
    });
    inner = `
      <div class="toolbar">
        <div class="chips">
          <button class="pill-btn sm ${state.logSource === 'full' ? 'active' : 'ghost'}" data-ls="full">Full log</button>
          <button class="pill-btn sm ${state.logSource === 'evidence' ? 'active' : 'ghost'}" data-ls="evidence">Run 1 evidence</button>
          <button class="pill-btn sm ${state.logFilter === 'all' ? 'active' : 'ghost'}" data-lf="all">All</button>
          <button class="pill-btn sm ${state.logFilter === 'pr' ? 'active' : 'ghost'}" data-lf="pr">PRs &amp; QG</button>
          <button class="pill-btn sm ${state.logFilter === 'warn' ? 'active' : 'ghost'}" data-lf="warn">Warn/Error</button>
          <button class="pill-btn sm ${state.logFilter === 'discord' ? 'active' : 'ghost'}" data-lf="discord">★ Discord</button>
        </div>
        <input class="input" id="logSearch" type="search" placeholder="Filter log…" value="${esc(state.logSearch)}" />
      </div>
      <div class="log-box">
        ${lines.map((l) => `
          <div class="log-row ${l.isDiscordAlert ? 'discord' : ''}">
            <span class="log-ts">${esc(fmtStamp(l.timestamp))}</span>
            <span class="log-lvl lvl-${esc(l.level)}">${l.isDiscordAlert ? '★ ' : ''}${esc(l.level)}</span>
            <span class="log-msg">${esc(l.message)}</span>
          </div>
        `).join('') || `<div class="empty">No matching log lines.</div>`}
      </div>
    `;
  } else {
    inner = renderFlowSvg();
  }

  el.innerHTML = `
    <div class="eyebrow">Check it yourself</div>
    <h2 class="sec-title">Live tests, logs &amp; full audit.</h2>
    <p class="sec-sub">Run the real Vitest suites and TypeScript check right here, inspect every attempted issue, or read every timestamped line from the overnight runs.</p>

    <div class="verify-strip" style="margin-top:32px">
      <div class="verify-badges">
        <div class="verify-card">
          <div class="verify-card-label">Target Vitest</div>
          <div class="verify-card-val ${tr.target ? (tr.target.success ? 'text-ok' : 'text-bad') : 'mute'}">${tr.target ? `${tr.target.numPassedTests}/${tr.target.numTotalTests} pass` : 'Ready'}</div>
        </div>
        <div class="verify-card">
          <div class="verify-card-label">Demo Vitest</div>
          <div class="verify-card-val ${tr.demo ? (tr.demo.success ? 'text-ok' : 'text-bad') : 'mute'}">${tr.demo ? `${tr.demo.numPassedTests}/${tr.demo.numTotalTests} pass` : 'Ready'}</div>
        </div>
        <div class="verify-card">
          <div class="verify-card-label">tsc --noEmit</div>
          <div class="verify-card-val ${tr.tsc ? (tr.tsc.success ? 'text-ok' : 'text-bad') : 'mute'}">${state.runningTests.tsc || state.runningTests.all ? 'Checking…' : tr.tsc ? (tr.tsc.success ? '0 errors' : `${tr.tsc.errorCount} errors`) : 'Ready'}</div>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${state.staticMode
          ? `<span class="tag amber">Verified Snapshot · ${esc(fmtStamp(state.staticData?.builtAt))}</span>`
          : `<button class="pill-btn amber" id="btnRunAll" ${state.runningTests.all ? 'disabled' : ''} type="button">
              ${state.runningTests.all ? '<span class="spinner"></span> Running…' : 'Run All Checks'}
            </button>
            <button class="pill-btn ghost sm" id="btnRunTsc" ${state.runningTests.tsc || state.runningTests.all ? 'disabled' : ''} type="button">tsc</button>`}
      </div>
    </div>

    <div class="suite-grid">
      ${renderSuiteCol(tr.target, 'target', 'WeMakeDev_target (inventory-tracker)')}
      ${renderSuiteCol(tr.demo, 'demo', 'WeMakeDev_demo (Omega orchestrator)')}
    </div>

    <div class="stack-tabs">
      <button class="stack-tab ${state.explorerTab === 'ledger' ? 'active' : ''}" data-et="ledger">Shift Ledger <span class="count">${snap.summary.totalAttempted}</span></button>
      <button class="stack-tab ${state.explorerTab === 'logs' ? 'active' : ''}" data-et="logs">Full Log <span class="count">${(snap.logs || []).length}</span></button>
      <button class="stack-tab ${state.explorerTab === 'flow' ? 'active' : ''}" data-et="flow">Architecture Flow</button>
    </div>

    <div class="panel">${inner}</div>
  `;

  document.getElementById('btnRunAll')?.addEventListener('click', () => runTests('all'));
  document.getElementById('btnRunTsc')?.addEventListener('click', () => runTests('tsc'));
  el.querySelectorAll('[data-run-scope-test]').forEach((b) => b.addEventListener('click', () => runTests(b.dataset.runScopeTest)));
  el.querySelectorAll('[data-toggle-suite]').forEach((h) => h.addEventListener('click', () => {
    const k = h.dataset.toggleSuite;
    state.expandedSuites.has(k) ? state.expandedSuites.delete(k) : state.expandedSuites.add(k);
    renderExplorer();
  }));
  el.querySelectorAll('[data-et]').forEach((b) => b.addEventListener('click', () => { state.explorerTab = b.dataset.et; renderExplorer(); }));
  el.querySelectorAll('[data-if]').forEach((b) => b.addEventListener('click', () => { state.issueFilter = b.dataset.if; renderExplorer(); }));
  el.querySelectorAll('[data-ls]').forEach((b) => b.addEventListener('click', () => { state.logSource = b.dataset.ls; renderExplorer(); }));
  el.querySelectorAll('[data-lf]').forEach((b) => b.addEventListener('click', () => { state.logFilter = b.dataset.lf; renderExplorer(); }));
  el.querySelectorAll('[data-flow]').forEach((n) => n.addEventListener('click', () => { state.selectedFlowNode = n.dataset.flow; renderExplorer(); }));

  const lsInput = document.getElementById('ledgerSearch');
  if (lsInput) lsInput.addEventListener('input', (e) => {
    state.issueSearch = e.target.value;
    const p = e.target.selectionStart;
    renderExplorer();
    const nx = document.getElementById('ledgerSearch');
    if (nx) { nx.focus(); nx.setSelectionRange(p, p); }
  });
  const logInput = document.getElementById('logSearch');
  if (logInput) logInput.addEventListener('input', (e) => {
    state.logSearch = e.target.value;
    const p = e.target.selectionStart;
    renderExplorer();
    const nx = document.getElementById('logSearch');
    if (nx) { nx.focus(); nx.setSelectionRange(p, p); }
  });
  bindCommonClicks(el);
}

// ---------- Slide-Over Drawer ----------
function showDrawer(eyebrow, title, html) {
  document.getElementById('drawerEyebrow').textContent = eyebrow;
  document.getElementById('drawerTitle').textContent = title;
  document.getElementById('drawerBody').innerHTML = html;
  document.getElementById('drawerBackdrop').classList.remove('hidden');
  document.getElementById('detailDrawer').classList.remove('hidden');
}

function closeDrawer() {
  document.getElementById('drawerBackdrop').classList.add('hidden');
  document.getElementById('detailDrawer').classList.add('hidden');
}

async function openIssueDrawer(issueKey) {
  const issue = state.snapshot?.issues?.find((i) => i.issueKey === issueKey);
  if (!issue) return;

  const calloutCls = issue.outcome === 'pr_opened' ? 'ok' : issue.failureCategory === 'test_failed' ? 'bad' : 'amber';
  showDrawer(
    `Run ${issue.runNumber} · Cycle ${issue.runCycle} · Issue #${issue.order}`,
    issue.issueKey,
    `
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        ${outcomeTag(issue)}
        ${issue.severity ? `<span class="tag">${esc(issue.severity)}</span>` : ''}
        ${issue.rule ? `<span class="tag">${esc(issue.rule)}</span>` : ''}
        ${issue.prUrl ? `<a class="pill-btn sm amber" style="margin-left:auto" href="${esc(issue.prUrl)}" target="_blank" rel="noopener">Open PR #${issue.prNumber} ↗</a>` : ''}
      </div>
      <div class="callout ${calloutCls}">
        <strong>${esc(issue.message)}</strong><br />
        <span style="opacity:.9">${esc(whatItDid(issue))}</span>
      </div>
      ${issue.tirionExitStatus && issue.tirionExitStatus !== '0'
        ? `<div class="callout amber"><strong>Resilience proof:</strong> Tirion exited with status <code>${esc(issue.tirionExitStatus)}</code>, yet Fixer checked the working tree instead of throwing away a clean edit.</div>`
        : ''}
      <div class="kv-grid">
        <div class="kv"><div class="kv-k">Location</div><div class="kv-v">${esc(issue.file || '—')}${issue.line ? `:${issue.line}` : ''}</div></div>
        <div class="kv"><div class="kv-k">Fixer (Tirion)</div><div class="kv-v">${esc(fmtDur(issue.fixerDurationMs))}</div></div>
        <div class="kv"><div class="kv-k">npm test</div><div class="kv-v ${issue.testsPassed === true ? 'text-ok' : issue.testsPassed === false ? 'text-bad' : 'mute'}">${issue.testsPassed === true ? `PASS (${esc(fmtDur(issue.testsDurationMs))})` : issue.testsPassed === false ? `FAIL (${esc(fmtDur(issue.testsDurationMs))})` : 'SKIPPED'}</div></div>
        <div class="kv"><div class="kv-k">Total time</div><div class="kv-v">${esc(fmtDur(issue.totalDurationMs))}</div></div>
      </div>
      <div>
        <div class="drawer-label">SonarQube quality gate polls</div>
        ${issue.qgPolls?.length
          ? `<div class="poll-row">${issue.qgPolls.map((p) => `<span class="poll-pill ${p.result === 'status=OK' ? 'ok' : p.result === 'status=ERROR' ? 'err' : 'retry'}">#${p.attempt} ${esc(p.result)} · ${esc(fmtClock(p.timestamp))}</span>`).join('')}</div>`
          : `<div class="faint" style="font-size:12.5px">No PR pushed — quality gate polling skipped.</div>`}
      </div>
      <div>
        <div class="drawer-label">Live unified diff</div>
        <div id="drawerDiffSlot">${issue.prNumber ? `<div class="empty"><span class="spinner"></span> Fetching PR #${issue.prNumber} diff…</div>` : `<div class="callout amber">No pull request was opened (${esc(issue.failureReason || 'no change produced')}).</div>`}</div>
      </div>
      <div>
        <div class="drawer-label">Timestamped events (${(issue.events || []).length})</div>
        <pre class="code-pre" style="max-height:220px;font-size:11.5px">${esc((issue.events || []).map((e) => `[${e.timestamp}] ${e.message}`).join('\n'))}</pre>
      </div>
    `
  );

  if (issue.prNumber) {
    try {
      const diff = await ensureDiff(issue.prNumber);
      const slot = document.getElementById('drawerDiffSlot');
      if (slot) slot.innerHTML = renderDiffLines(diff);
    } catch (err) {
      const slot = document.getElementById('drawerDiffSlot');
      if (slot) slot.innerHTML = `<div class="callout amber">Diff fetch failed: ${esc(err.message)}</div>`;
    }
  }
}

async function openPrDrawer(prNumber) {
  const pr = state.snapshot?.prs?.find((p) => p.number === prNumber);
  if (!pr) return;
  showDrawer(
    `Pull Request · ${state.snapshot.config.targetRepoSlug}`,
    `PR #${pr.number} · ${pr.state}`,
    `
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="tag ${pr.state === 'MERGED' ? 'amber' : pr.state === 'OPEN' ? 'ok' : ''}">${esc(pr.state)}</span>
        <span class="tag mono">+${pr.additions} / -${pr.deletions} (${pr.changedFiles} files)</span>
        <a class="pill-btn sm amber" style="margin-left:auto" href="${esc(pr.url)}" target="_blank" rel="noopener">Open on GitHub ↗</a>
      </div>
      <div class="callout">${esc(pr.title)}${pr.body ? `<br /><span class="mute" style="font-size:12.5px">${esc(pr.body)}</span>` : ''}</div>
      <div>
        <div class="drawer-label">Unified diff</div>
        <div id="prDiffSlot"><div class="empty"><span class="spinner"></span> Fetching live diff…</div></div>
      </div>
    `
  );
  try {
    const diff = await ensureDiff(prNumber);
    const slot = document.getElementById('prDiffSlot');
    if (slot) slot.innerHTML = renderDiffLines(diff);
  } catch (err) {
    const slot = document.getElementById('prDiffSlot');
    if (slot) slot.innerHTML = `<div class="callout amber">Diff load failed: ${esc(err.message)}</div>`;
  }
}

function bindCommonClicks(root) {
  root.querySelectorAll('[data-stop]').forEach((el) => el.addEventListener('click', (e) => e.stopPropagation()));
  root.querySelectorAll('[data-open-issue]').forEach((el) => el.addEventListener('click', () => openIssueDrawer(el.dataset.openIssue)));
  root.querySelectorAll('[data-open-pr]').forEach((el) => el.addEventListener('click', () => openPrDrawer(Number(el.dataset.openPr))));
}

function renderAll() {
  const snap = state.snapshot;
  if (!snap) return;
  document.getElementById('navDemoRepo').href = snap.config.demoRepoUrl;
  document.getElementById('footerDemoLink').href = snap.config.demoRepoUrl;
  document.getElementById('footerTargetLink').href = snap.config.targetRepoUrl;
  document.getElementById('footerSyncText').textContent = state.staticMode
    ? `Snapshot ${fmtStamp(state.staticData?.builtAt)}`
    : `Synced ${fmtClock(snap.generatedAt)}`;

  renderHeroStrip();
  renderNight();
  renderCrew();
  renderFixSpotlight();
  renderMorning();
  renderStack();
  renderExplorer();
}

// ---------- Data & SSE (Dual-Mode: Live Server or Static GitHub Pages) ----------
function applySnapshotData(snap) {
  state.snapshot = snap;
  const hasSelected = (snap.prs || []).some((p) => p.number === state.spotlightPr);
  if (!hasSelected) {
    const first = (snap.prs || []).find((p) => p.headRefName?.startsWith('nightcrew-'));
    if (first) state.spotlightPr = first.number;
  }
}

async function loadStaticSnapshot(notify = false) {
  const res = await fetch('./data.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`data.json HTTP ${res.status}`);
  const payload = await res.json();
  state.staticMode = true;
  state.staticData = payload;
  if (payload.evidenceLog) state.evidenceLogData = payload.evidenceLog;
  if (payload.diffs) {
    for (const [prNum, diff] of Object.entries(payload.diffs)) {
      state.diffCache.set(Number(prNum), diff);
    }
  }
  applySnapshotData(payload.snapshot);
  updateLivePill();
  renderAll();
  if (notify) toast(`Static snapshot built ${fmtStamp(payload.builtAt)}`);
}

async function refreshSnapshot(force = false) {
  if (state.staticMode) {
    try { await loadStaticSnapshot(force); } catch (err) { toast(`Load failed: ${err.message}`); }
    return;
  }
  try {
    const res = await fetch(force ? '/api/snapshot?refresh=1' : '/api/snapshot');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    applySnapshotData(await res.json());
    renderAll();
    if (force) toast('Synced live GitHub PRs & SonarQube');
  } catch (err) {
    // Seamless fallback to static data.json if no backend exists
    try {
      await loadStaticSnapshot(false);
    } catch {
      toast(`Sync failed: ${err.message}`);
    }
  }
}

async function runTests(scope) {
  if (state.staticMode) {
    toast('Live test execution runs on localhost:4321 (showing recorded results here)');
    return;
  }
  state.runningTests[scope] = true;
  if (scope === 'all') { state.runningTests.target = true; state.runningTests.demo = true; state.runningTests.tsc = true; }
  renderExplorer();
  try {
    const res = await fetch(`/api/run-tests?scope=${encodeURIComponent(scope)}`, { method: 'POST' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (state.snapshot) state.snapshot.testResults = data;
    toast('Live checks complete');
  } catch (err) {
    toast(`Test error: ${err.message}`);
  } finally {
    state.runningTests = { all: false, target: false, demo: false, tsc: false };
    renderHeroStrip();
    renderExplorer();
  }
}

function connectSSE() {
  if (state.staticMode) return;
  const es = new EventSource('/api/stream');
  es.onopen = () => { state.sseConnected = true; updateLivePill(); };
  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'update' && msg.snapshot) {
        state.snapshot = msg.snapshot;
        if (!state.replayPlaying) renderAll();
      }
    } catch { /* ping */ }
  };
  es.onerror = () => { state.sseConnected = false; updateLivePill(); };
}

// ---------- Wire Controls & Shortcuts ----------
document.getElementById('btnWatchNight').addEventListener('click', () => {
  document.getElementById('night').scrollIntoView({ behavior: 'smooth' });
  state.replayIndex = 0;
  setTimeout(startNightReplay, 350);
});
document.getElementById('btnSync').addEventListener('click', () => refreshSnapshot(true));
document.getElementById('btnStage').addEventListener('click', () => {
  document.body.classList.toggle('stage');
  toast(document.body.classList.contains('stage') ? 'Stage mode ON (larger text for recording)' : 'Stage mode OFF');
});
document.getElementById('btnCloseDrawer').addEventListener('click', closeDrawer);
document.getElementById('drawerBackdrop').addEventListener('click', closeDrawer);

document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  if (e.key === 'Escape') closeDrawer();
  if (e.key === 'r' || e.key === 'R') refreshSnapshot(true);
});

// Boot — avoid 404 console noise on GitHub Pages / static hosts
const isLikelyStaticHost =
  window.location.hostname.endsWith('.github.io') ||
  window.location.protocol === 'file:';

if (isLikelyStaticHost) {
  loadStaticSnapshot(false).catch((err) => toast(`Failed to load snapshot: ${err.message}`));
} else {
  refreshSnapshot(false).then(() => {
    if (!state.staticMode) connectSSE();
  });
}
