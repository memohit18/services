import { JOB_AGENT_QUEUES } from '../queue/queue.constants';

export const BACKGROUND_TASK_TYPES = {
  maintain: 'ja.maintain',
  discover: 'ja.discover',
  pipeline: 'ja.pipeline',
  intel: 'ja.intel',
  prepare: 'ja.prepare',
  agent: 'ja.agent',
  followup: 'ja.followup',
} as const;

export type BackgroundTaskType =
  (typeof BACKGROUND_TASK_TYPES)[keyof typeof BACKGROUND_TASK_TYPES];

export const BACKGROUND_TASK_STATUS = {
  pending: 'pending',
  queued: 'queued',
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  cancelled: 'cancelled',
} as const;

export type BackgroundTaskStatus =
  (typeof BACKGROUND_TASK_STATUS)[keyof typeof BACKGROUND_TASK_STATUS];

export const TASK_EXECUTION_STATUS = {
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  cancelled: 'cancelled',
} as const;

export const QUEUE_BY_TASK_TYPE = {
  [BACKGROUND_TASK_TYPES.maintain]: JOB_AGENT_QUEUES.maintain,
  [BACKGROUND_TASK_TYPES.discover]: JOB_AGENT_QUEUES.discover,
  [BACKGROUND_TASK_TYPES.pipeline]: JOB_AGENT_QUEUES.pipeline,
  [BACKGROUND_TASK_TYPES.intel]: JOB_AGENT_QUEUES.intel,
  [BACKGROUND_TASK_TYPES.prepare]: JOB_AGENT_QUEUES.prepare,
  [BACKGROUND_TASK_TYPES.agent]: JOB_AGENT_QUEUES.agent,
  [BACKGROUND_TASK_TYPES.followup]: JOB_AGENT_QUEUES.followup,
} as const;
