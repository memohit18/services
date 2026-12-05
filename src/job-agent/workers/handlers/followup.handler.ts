import { Injectable, Logger } from '@nestjs/common';
import type PgBoss from 'pg-boss';
import { OutreachService } from '../../../outreach/outreach.service';
import { PgBossService } from '../../../queue/pg-boss.service';
import { JOB_AGENT_QUEUES } from '../../../queue/queue.constants';
import { BACKGROUND_TASK_TYPES } from '../../job-agent.constants';
import { BackgroundTasksService } from '../../tasks/tasks.service';
import type { JobAgentJobPayload } from '../../types/job-payloads';

type FollowUpJob = PgBoss.JobWithMetadata<
  JobAgentJobPayload & {
    payload?: { followUpId?: string; draftId?: string };
  }
>;

@Injectable()
export class FollowupHandler {
  private readonly logger = new Logger(FollowupHandler.name);
  private readonly workerId = `worker-${process.pid}`;

  constructor(
    private readonly pgBoss: PgBossService,
    private readonly tasks: BackgroundTasksService,
    private readonly outreach: OutreachService,
  ) {}

  async register(concurrency: number) {
    const options = {
      batchSize: 1,
      pollingIntervalSeconds: 2,
      includeMetadata: true as const,
    };

    const handler = async (jobs: FollowUpJob[]) => {
      for (const job of jobs) {
        await this.handle(job);
      }
    };

    for (let i = 0; i < concurrency; i += 1) {
      await this.pgBoss.work(JOB_AGENT_QUEUES.followup, options, handler);
    }

    this.logger.log(`Registered followup handler (concurrency=${concurrency})`);
  }

  private async handle(job: FollowUpJob) {
    const backgroundTaskId = job.data?.backgroundTaskId;
    const followUpId = job.data?.payload?.followUpId;
    if (!backgroundTaskId || !followUpId) {
      this.logger.warn(`Follow-up job ${job.id} missing required payload`);
      return;
    }

    const attempt =
      typeof job.retryCount === 'number' ? job.retryCount + 1 : 1;

    const { execution } = await this.tasks.markRunning({
      backgroundTaskId,
      pgBossJobId: job.id,
      workerId: this.workerId,
      attempt,
    });

    try {
      // Never auto-send — only flip to awaiting_approval for the user.
      const result = await this.outreach.markFollowUpDue(followUpId);
      await this.tasks.markSucceeded({
        backgroundTaskId,
        executionId: execution.id,
        result: {
          followUpId: result.id,
          status: result.status,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Follow-up handling failed';
      await this.tasks.markFailed({
        backgroundTaskId,
        executionId: execution.id,
        error: message,
      });
      throw error;
    }
  }
}
