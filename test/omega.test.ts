import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../src/state.js';

const { runFixerMock, runGatekeeperMock } = vi.hoisted(() => ({
  runFixerMock: vi.fn(),
  runGatekeeperMock: vi.fn()
}));

vi.mock('../src/fixer.js', () => ({
  runFixer: runFixerMock
}));

vi.mock('../src/gatekeeper.js', () => ({
  runGatekeeper: runGatekeeperMock
}));

describe('runIssueThroughOmega', () => {
  let tempDir: string;
  let omegaModule: typeof import('../src/omega.js');

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-test-'));
    vi.spyOn(process, 'cwd').mockReturnValue(tempDir);
    omegaModule = await import('../src/omega.js');
  }, 30000);

  beforeEach(() => {
    runFixerMock.mockReset();
    runGatekeeperMock.mockReset();
    fs.rmSync(path.join(tempDir, 'runs'), { recursive: true, force: true });
    fs.rmSync(path.join(tempDir, 'reports'), { recursive: true, force: true });
  });

  afterAll(() => {
    vi.restoreAllMocks();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('returns the gatekeeper result when fixer succeeds', async () => {
    const issue: Issue = {
      key: 'TEST-100',
      severity: 'LOW',
      component: 'proj:src/app.ts',
      message: 'Remove unused variable',
      file: 'src/app.ts',
      line: 12
    };
    const expected = { success: true, prUrl: 'https://github.com/org/repo/pull/42' };
    runFixerMock.mockResolvedValue(true);
    runGatekeeperMock.mockResolvedValue(expected);

    const workDir = path.join(tempDir, 'work');
    const result = await omegaModule.runIssueThroughOmega(issue, workDir);

    expect(runFixerMock).toHaveBeenCalledTimes(1);
    expect(runFixerMock).toHaveBeenCalledWith(issue, workDir);
    expect(runGatekeeperMock).toHaveBeenCalledTimes(1);
    expect(runGatekeeperMock).toHaveBeenCalledWith(issue, workDir);
    expect(result).toEqual(expected);
    expect(omegaModule.OMEGA_CHECKPOINT_FILE.startsWith(tempDir)).toBe(true);
    expect(fs.existsSync(omegaModule.OMEGA_CHECKPOINT_FILE)).toBe(true);
  });

  it('returns "no change produced" without running gatekeeper when fixer returns false', async () => {
    const issue: Issue = {
      key: 'TEST-101',
      severity: 'LOW',
      component: 'proj:src/util.ts',
      message: 'Simplify boolean expression',
      file: 'src/util.ts',
      line: 7
    };
    runFixerMock.mockResolvedValue(false);

    const workDir = path.join(tempDir, 'work');
    const result = await omegaModule.runIssueThroughOmega(issue, workDir);

    expect(runFixerMock).toHaveBeenCalledTimes(1);
    expect(runGatekeeperMock).not.toHaveBeenCalled();
    expect(result).toEqual({ success: false, error: 'no change produced' });
  });
});
