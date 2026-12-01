import { Injectable, Logger } from '@nestjs/common';
import type PgBoss from 'pg-boss';
import { PgBossService } from '../../../queue/pg-boss.service';
import { JOB_AGENT_QUEUES } from '../../../queue/queue.constants';
import type { PipelineStage } from '../../pipelines/pipeline.service';
import { PipelineService } from '../../pipelines/pipeline.service';
import { BackgroundTasksService } from '../../tasks/tasks.service';
import type { JobAgentJobPayload } from '../../types/job-payloads';

type PipelineJob = PgBoss.JobWithMetadata<
  JobAgentJobPayload & {
    payload?: {
      stage?: PipelineStage;
      jobPostingId?: string;
    };
  }
>;

@Injectable()
export class PipelineHandler {
  private readonly logger = new Logger(PipelineHandler.name);
  private readonly workerId = `worker-${process.pid}`;

  constructor(
    private readonly pgBoss: PgBossService,
    private readonly tasks: BackgroundTasksService,
    private readonly pipeline: PipelineService,
  ) {}

  async register(concurrency: number) {
    const options = {
      batchSize: 1,
      pollingIntervalSeconds: 2,
      includeMetadata: true as const,
    };

    const handler = async (jobs: PipelineJob[]) => {
      for (const job of jobs) {
        await this.handle(job);
      }
    };

    for (let i = 0; i < concurrency; i += 1) {
      await this.pgBoss.work(JOB_AGENT_QUEUES.pipeline, options, handler);
    }

    this.logger.log(`Registered pipeline handler (concurrency=${concurrency})`);
  }

  private async handle(job: PipelineJob) {
    const backgroundTaskId = job.data?.backgroundTaskId;
    const jobPostingId = job.data?.payload?.jobPostingId;
    const stage = (job.data?.payload?.stage ?? 'full') as PipelineStage;

    if (!backgroundTaskId || !jobPostingId) {
      this.logger.warn(`Pipeline job ${job.id} missing required payload`);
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
      const result = await this.pipeline.runStage({
        userId: job.data.userId,
        jobPostingId,
        stage,
      });

      await this.tasks.markSucceeded({
        backgroundTaskId,
        executionId: execution.id,
        result: result as unknown as Record<string, unknown>,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Pipeline handler failed';
      await this.tasks.markFailed({
        backgroundTaskId,
        executionId: execution.id,
        error: message,
      });
      throw error;
    }
  }
}
