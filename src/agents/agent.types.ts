export type AgentCapabilityKey =
  | 'career.read'
  | 'jobs.discover'
  | 'jobs.match'
  | 'company.research'
  | 'referral.discover'
  | 'outreach.draft'
  | 'outreach.send'
  | 'resume.read'
  | 'application.prepare'
  | 'application.submit';

export type AgentDefinition = {
  key: string;
  name: string;
  description: string;
  responsibilities: string[];
  capabilities: AgentCapabilityKey[];
  /** Tools are domain-service contracts, not freeform shell/filesystem. */
  tools: string[];
  inputSchema: Record<string, string>;
  outputSchema: Record<string, string>;
  timeoutMs: number;
  maxRetries: number;
  /** Side effects that always need human approval before execution. */
  requiresApprovalFor: AgentCapabilityKey[];
};

export type PlannedStep = {
  stepKey: string;
  agentKey: string;
  title: string;
  dependsOn: string[];
  input?: Record<string, unknown>;
  requiresApproval: boolean;
};

export type ExecutionPlan = {
  summary: string;
  steps: PlannedStep[];
  notes: string[];
};

export const EXECUTION_STATUS = {
  draft: 'draft',
  planned: 'planned',
  awaitingApproval: 'awaiting_approval',
  approved: 'approved',
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  cancelled: 'cancelled',
} as const;

export const STEP_STATUS = {
  pending: 'pending',
  blocked: 'blocked',
  ready: 'ready',
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  skipped: 'skipped',
  cancelled: 'cancelled',
} as const;

export const APPROVAL_STATUS = {
  pending: 'pending',
  approved: 'approved',
  rejected: 'rejected',
} as const;
