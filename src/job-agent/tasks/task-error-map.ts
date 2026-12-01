export type TaskErrorMapping = {
  code: string;
  title: string;
  why: string;
  resolveHint: string;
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
        'Safe to acknowledge. No re-run needed — open Agents only if you want a new plan.',
      agentAction: 'open_agents',
    },
  },
  {
    match: /Execution stalled with blocked\/pending steps/i,
    mapping: {
      code: 'agent_stalled_steps',
      title: 'Agent stalled on blocked/pending steps',
      why: 'The supervisor found steps still blocked or pending (often waiting on approval or unmet dependencies) and no ready/failed step to progress, so it stopped as failed.',
      resolveHint:
        'In Agents: approve pending steps or fix deps, then Resume. Afterwards mark this task resolved with a note.',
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
      agentAction: 'open_agents',
    },
  },
];

const FALLBACK: TaskErrorMapping = {
  code: 'unknown_task_error',
  title: 'Unclassified task failure',
  why: 'The worker recorded an error that is not in the known map yet.',
  resolveHint: 'Add a comment with context, then acknowledge or resolve after handling.',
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
