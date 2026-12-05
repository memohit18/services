export const JOB_AGENT_QUEUES = {
  discover: 'ja.discover',
  pipeline: 'ja.pipeline',
  intel: 'ja.intel',
  prepare: 'ja.prepare',
  agent: 'ja.agent',
  maintain: 'ja.maintain',
  followup: 'ja.followup',
} as const;

export type JobAgentQueueName =
  (typeof JOB_AGENT_QUEUES)[keyof typeof JOB_AGENT_QUEUES];

export const ALL_JOB_AGENT_QUEUES: JobAgentQueueName[] = Object.values(
  JOB_AGENT_QUEUES,
);

export const PG_BOSS = Symbol('PG_BOSS');
