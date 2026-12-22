import * as fs from 'fs';
import * as path from 'path';
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  type AgentWorkflow,
  type AgentWorkflowCheckpoint,
  type AgentWorkflowRunOutput,
  type AgentWorkflowStreamEvent,
  type JsonObject,
  type ToolDefinition
} from '@future-agi/omega-core';
import { runFixer } from './fixer.js';
import { runGatekeeper } from './gatekeeper.js';
import { logMessage, type Issue } from './state.js';

export const OMEGA_CHECKPOINT_FILE = path.resolve(process.cwd(), 'runs', 'omega-checkpoint.json');

export interface GatekeeperResult {
  success: boolean;
  prUrl?: string;
  error?: string;
}

interface SavedCheckpoint {
  workflowRunId: string;
  checkpoint: AgentWorkflowCheckpoint;
}

interface WorkflowIssueInput {
  issue: Issue;
  workDir: string;
}

const issueSchema: JsonObject = {
  type: 'object',
  properties: {
    key: { type: 'string' },
    rule: { type: 'string' },
    severity: { type: 'string' },
    component: { type: 'string' },
    message: { type: 'string' },
    file: { type: 'string' },
    line: { type: 'number' }
  },
  required: ['key', 'severity', 'component', 'message'],
  additionalProperties: true
};

export function createTools(): ToolDefinition[] {
  const fixIssue = tool({
    name: 'fix_issue',
    description: 'Run the fixer agent for a SonarQube issue in workDir.',
    inputSchema: {
      type: 'object',
      properties: {
        issue: issueSchema,
        workDir: { type: 'string' }
      },
      required: ['issue', 'workDir'],
      additionalProperties: false
    },
    execute: async (input) => {
      const { issue, workDir } = input as unknown as WorkflowIssueInput;
      const fixed = await runFixer(issue, workDir);
      return { fixed };
    }
  });

  const verifyFix = tool({
    name: 'verify_fix',
    description: 'Run the gatekeeper to verify a fix, or return failure without running when fix_issue returned false.',
    inputSchema: {
      type: 'object',
      properties: {
        issue: issueSchema,
        workDir: { type: 'string' },
        fixed: { type: 'boolean' }
      },
      required: ['issue', 'workDir', 'fixed'],
      additionalProperties: false
    },
    execute: async (input): Promise<JsonObject> => {
      const { issue, workDir, fixed } = input as unknown as WorkflowIssueInput & { fixed: boolean };
      if (!fixed) {
        return { success: false, error: 'no change produced' };
      }
      const result = await runGatekeeper(issue, workDir);
      return {
        success: result.success,
        ...(result.prUrl !== undefined ? { prUrl: result.prUrl } : {}),
        ...(result.error !== undefined ? { error: result.error } : {})
      };
    }
  });

  return [fixIssue, verifyFix];
}

export function issueWorkflow(): AgentWorkflow {
  return defineWorkflow({
    id: 'night-shift-issue',
    name: 'Night shift issue workflow',
    steps: [
      inputStep('input'),
      toolStep('fix_issue', 'fix_issue', {
        arguments: {
          issue: '{{input.issue}}',
          workDir: '{{input.workDir}}'
        }
      }),
      toolStep('verify_fix', 'verify_fix', {
        arguments: {
          issue: '{{input.issue}}',
          workDir: '{{input.workDir}}',
          fixed: '{{nodes.fix_issue.content.fixed}}'
        }
      }),
      outputStep('output', {
        inputFrom: 'nodes.verify_fix.content'
      })
    ]
  }).workflow;
}

export function checkpointSaver(checkpointFile: string = OMEGA_CHECKPOINT_FILE) {
  return (event: AgentWorkflowStreamEvent): void => {
    if (event.kind !== 'workflow.checkpointed' || !event.checkpoint) return;
    fs.mkdirSync(path.dirname(checkpointFile), { recursive: true });
    const tempFile = `${checkpointFile}.tmp`;
    fs.writeFileSync(
      tempFile,
      JSON.stringify({ workflowRunId: event.workflowRunId, checkpoint: event.checkpoint }, null, 2),
      'utf8'
    );
    fs.renameSync(tempFile, checkpointFile);
  };
}

export function readSavedCheckpoint(checkpointFile: string = OMEGA_CHECKPOINT_FILE): SavedCheckpoint | null {
  if (!fs.existsSync(checkpointFile)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(checkpointFile, 'utf8');
    return JSON.parse(raw) as SavedCheckpoint;
  } catch (err) {
    logMessage(`Warning: failed to read omega checkpoint file: ${err}`);
    return null;
  }
}

export function createRunner(
  onEvent: (event: AgentWorkflowStreamEvent) => Promise<void> | void = checkpointSaver(OMEGA_CHECKPOINT_FILE)
): AgentWorkflowRunner {
  const tools = new ToolRegistry();
  for (const definition of createTools()) {
    tools.register(definition);
  }
  const runtime = new OmegaRuntime({ tools });
  return new AgentWorkflowRunner({ runtime, agents: [], onEvent });
}

export async function resumeFromDisk(
  checkpointFile: string = OMEGA_CHECKPOINT_FILE,
  onEvent: (event: AgentWorkflowStreamEvent) => Promise<void> | void = checkpointSaver(checkpointFile)
): Promise<AgentWorkflowRunOutput> {
  const saved = readSavedCheckpoint(checkpointFile);
  if (!saved) {
    throw new Error(`No omega checkpoint found at ${checkpointFile}`);
  }
  const runner = createRunner(onEvent);
  const input = saved.checkpoint.state.input;
  return runner.resume(issueWorkflow(), { input: input ?? {} }, { checkpoint: saved.checkpoint });
}

export async function runIssueThroughOmega(issue: Issue, workDir: string): Promise<GatekeeperResult> {
  const saved = readSavedCheckpoint(OMEGA_CHECKPOINT_FILE);
  const savedInput = saved?.checkpoint?.state?.input as Partial<WorkflowIssueInput> | undefined;
  let result: AgentWorkflowRunOutput;

  if (saved?.checkpoint && savedInput?.issue?.key === issue.key) {
    logMessage(`Resuming Omega workflow from checkpoint for issue ${issue.key}`);
    result = await resumeFromDisk(OMEGA_CHECKPOINT_FILE);
  } else {
    logMessage(`Starting new Omega workflow run for issue ${issue.key}`);
    const runner = createRunner(checkpointSaver(OMEGA_CHECKPOINT_FILE));
    const input = JSON.parse(JSON.stringify({ issue, workDir })) as JsonObject;
    result = await runner.run(issueWorkflow(), { input });
  }

  if (result.status !== 'succeeded') {
    const failedStep = [...result.steps].reverse().find(step => step.status === 'failed');
    return {
      success: false,
      error: failedStep?.error || result.statusReason || `Omega workflow ended with status ${result.status}`
    };
  }

  const output = result.output;
  if (output && typeof output === 'object' && !Array.isArray(output) && 'success' in output) {
    return output as unknown as GatekeeperResult;
  }

  return {
    success: false,
    error: 'Omega workflow completed without a valid gatekeeper result.'
  };
}
