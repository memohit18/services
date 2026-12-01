import { Injectable, Logger } from '@nestjs/common';
import type PgBoss from 'pg-boss';
import { ApplicationsService } from '../../applications/applications.service';
import { BACKGROUND_TASK_TYPES } from '../../job-agent.constants';
import { BackgroundTasksService } from '../../tasks/tasks.service';
import type { JobAgentJobPayload } from '../../types/job-payloads';
import { PgBossService } from '../../../queue/pg-boss.service';
import { JOB_AGENT_QUEUES } from '../../../queue/queue.constants';

type PrepareJob = PgBoss.JobWithMetadata<
  JobAgentJobPayload & {
    payload?: {
      applicationId?: string;
      jobPostingId?: string;
    };
  }
>;

@Injectable()
export class PrepareHandler {
  private readonly logger = new Logger(PrepareHandler.name);
  private readonly workerId = `worker-${process.pid}`;

  constructor(
    private readonly pgBoss: PgBossService,
    private readonly tasks: BackgroundTasksService,
    private readonly applications: ApplicationsService,
  ) {}

  async register(concurrency: number) {
    const options = {
      batchSize: 1,
      pollingIntervalSeconds: 2,
      includeMetadata: true as const,
    };

    const handler = async (jobs: PrepareJob[]) => {
      for (const job of jobs) {
        await this.handle(job);
      }
    };

    for (let i = 0; i < concurrency; i += 1) {
      await this.pgBoss.work(JOB_AGENT_QUEUES.prepare, options, handler);
    }

    this.logger.log(`Registered prepare handler (concurrency=${concurrency})`);
  }

  private async handle(job: PrepareJob) {
    const backgroundTaskId = job.data?.backgroundTaskId;
    const applicationId = job.data?.payload?.applicationId;
    if (!backgroundTaskId || !applicationId) {
      this.logger.warn(`Prepare job ${job.id} missing required payload`);
      return;
    }

    if (
      job.data?.type &&
      job.data.type !== BACKGROUND_TASK_TYPES.prepare
    ) {
      this.logger.warn(`Unexpected prepare job type ${job.data.type}`);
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
      const result = await this.applications.runPrepare(applicationId);
      await this.tasks.markSucceeded({
        backgroundTaskId,
        executionId: execution.id,
        result: {
          applicationId: result.id,
          status: result.status,
          prepareRevision: result.prepareRevision,
          channelKind: result.channelKind,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Prepare handler failed';
      await this.tasks.markFailed({
        backgroundTaskId,
        executionId: execution.id,
        error: message,
      });
      throw error;
    }
  }
}
