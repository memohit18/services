export type TaskErrorReasonKind = 'business' | 'technical';

export type TaskErrorMapping = {
  code: string;
  title: string;
  why: string;
  resolveHint: string;
  /** business = expected product/lifecycle stop; technical = investigate */
  reasonKind: TaskErrorReasonKind;
  /** Auto-acknowledge/close so we don't debug expected stops */
  autoClose: boolean;
  agentAction?: 'open_agents' | 'none';
};

const MAPPINGS: Array<{ match: RegExp; mapping: TaskErrorMapping }> = [
  {
    match: /Cannot run execution in status succeeded/i,
    mapping: {
      code: 'agent_already_succeeded',
      title: 'Agent already finished successfully',
      why: 'A ja.agent worker tried to run an execution that was already in status succeeded. Usually a double-click on Run, a duplicate queue job, or a retry after success.',
      resolveHint:
        'No action needed — closed automatically as a business/lifecycle no-op.',
      reasonKind: 'business',
      autoClose: true,
      agentAction: 'none',
    },
  },
  {
    match: /Execution stalled with blocked\/pending steps/i,
    mapping: {
      code: 'agent_stalled_steps',
      title: 'Agent stopped for approval / pending steps',
      why: 'The supervisor found steps still blocked or pending (approval gate or unmet dependencies) and stopped. This is an expected business pause, not a worker crash.',
      resolveHint:
        'Closed automatically as a business stop. Continue in Agents: approve pending steps, then Resume.',
      reasonKind: 'business',
      autoClose: true,
      agentAction: 'open_agents',
    },
  },
  {
    match: /Cannot run execution in status (planned|awaiting_approval|cancelled)/i,
    mapping: {
      code: 'agent_wrong_lifecycle_status',
      title: 'Agent run blocked by lifecycle status',
      why: 'Worker attempted to run while the execution was not in an executable status (planned / awaiting approval / cancelled). Expected when Run is clicked too early or after cancel.',
      resolveHint:
        'Closed automatically as a business/lifecycle stop. Approve the plan in Agents first, then Run/Resume.',
      reasonKind: 'business',
      autoClose: true,
      agentAction: 'open_agents',
    },
  },
  {
    match: /One or more steps failed/i,
    mapping: {
      code: 'agent_step_failed',
      title: 'One or more agent steps failed',
      why: 'A domain agent step returned failure while the plan was running.',
      resolveHint:
        'Inspect the failed step in Agents, then Resume after fixing the cause.',
      reasonKind: 'technical',
      autoClose: false,
      agentAction: 'open_agents',
    },
  },
];

const FALLBACK: TaskErrorMapping = {
  code: 'unknown_task_error',
  title: 'Unclassified task failure',
  why: 'The worker recorded an error that is not in the known map yet.',
  resolveHint: 'Add a comment with context, then acknowledge or resolve after handling.',
  reasonKind: 'technical',
  autoClose: false,
  agentAction: 'none',
};

export function mapTaskError(error: string | null | undefined): TaskErrorMapping {
  const text = (error || '').trim();
  if (!text) {
    return {
      ...FALLBACK,
      code: 'no_error_message',
      title: 'Failed without error message',
      why: 'Task marked failed but no error string was stored.',
    };
  }
  for (const entry of MAPPINGS) {
    if (entry.match.test(text)) return entry.mapping;
  }
  return FALLBACK;
}

export function isBusinessAutoClose(mapping: TaskErrorMapping): boolean {
  return mapping.reasonKind === 'business' && mapping.autoClose;
}
