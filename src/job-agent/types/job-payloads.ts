import type { BackgroundTaskType } from '../job-agent.constants';

export type JobAgentJobPayload = {
  backgroundTaskId: string;
  userId?: string | null;
  type: BackgroundTaskType | string;
  payload?: Record<string, unknown>;
};

export type MaintainJobPayload = JobAgentJobPayload & {
  type: 'ja.maintain';
  payload?: {
    reason?: string;
  };
};
