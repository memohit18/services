import { Injectable, Logger } from '@nestjs/common';
import type PgBoss from 'pg-boss';
import { PrismaService } from '../../../prisma/prisma.service';
import { PgBossService } from '../../../queue/pg-boss.service';
import { JOB_AGENT_QUEUES } from '../../../queue/queue.constants';
import {
  BACKGROUND_TASK_STATUS,
  BACKGROUND_TASK_TYPES,
} from '../../job-agent.constants';
import { BackgroundTasksService } from '../../tasks/tasks.service';
import type { MaintainJobPayload } from '../../types/job-payloads';

type MaintainJob = PgBoss.JobWithMetadata<MaintainJobPayload & {
  __scheduled?: boolean;
}>;

@Injectable()
export class MaintainHandler {
  private readonly logger = new Logger(MaintainHandler.name);
  private readonly workerId = `worker-${process.pid}`;

  constructor(
    private readonly pgBoss: PgBossService,
    private readonly tasks: BackgroundTasksService,
    private readonly prisma: PrismaService,
  ) {}

  async register(concurrency: number) {
    const options = {
      batchSize: 1,
      pollingIntervalSeconds: 2,
      includeMetadata: true as const,
    };

    const handler = async (jobs: MaintainJob[]) => {
      for (const job of jobs) {
        await this.handle(job);
      }
    };

    for (let i = 0; i < concurrency; i += 1) {
      await this.pgBoss.work(JOB_AGENT_QUEUES.maintain, options, handler);
    }

    this.logger.log(
      `Registered maintain handler (concurrency=${concurrency}, workerId=${this.workerId})`,
    );
  }

  private async resolveBackgroundTaskId(job: MaintainJob): Promise<string | null> {
    if (job.data?.backgroundTaskId) {
      return job.data.backgroundTaskId;
    }

    if (!job.data?.__scheduled && job.data?.payload?.reason !== 'scheduled-tick') {
      return null;
    }

    const created = await this.prisma.backgroundTask.create({
      data: {
        userId: null,
        type: BACKGROUND_TASK_TYPES.maintain,
        queueName: JOB_AGENT_QUEUES.maintain,
        status: BACKGROUND_TASK_STATUS.queued,
        payload: {
          reason: job.data?.payload?.reason ?? 'scheduled-tick',
        },
        pgBossJobId: job.id,
      },
    });

    return created.id;
  }

  private async handle(job: MaintainJob) {
    const backgroundTaskId = await this.resolveBackgroundTaskId(job);
    if (!backgroundTaskId) {
      this.logger.warn(`Maintain job ${job.id} missing backgroundTaskId`);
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
      const [taskCount, profileCount] = await Promise.all([
        this.prisma.backgroundTask.count(),
        this.prisma.careerProfile.count(),
      ]);

      const result = {
        ok: true,
        type: BACKGROUND_TASK_TYPES.maintain,
        checkedAt: new Date().toISOString(),
        workerId: this.workerId,
        reason: job.data?.payload?.reason ?? null,
        stats: {
          backgroundTasks: taskCount,
          careerProfiles: profileCount,
        },
      };

      await this.tasks.appendEvent(
        execution.id,
        'info',
        'Maintain checks completed',
        result.stats,
      );
      await this.tasks.markSucceeded({
        backgroundTaskId,
        executionId: execution.id,
        result,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Maintain handler failed';
      await this.tasks.markFailed({
        backgroundTaskId,
        executionId: execution.id,
        error: message,
      });
      throw error;
    }
  }
}
