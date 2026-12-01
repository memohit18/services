import { Injectable, Logger } from '@nestjs/common';
import type PgBoss from 'pg-boss';
import { BackgroundTasksService } from '../job-agent/tasks/tasks.service';
import type { JobAgentJobPayload } from '../job-agent/types/job-payloads';
import { PgBossService } from '../queue/pg-boss.service';
import { JOB_AGENT_QUEUES } from '../queue/queue.constants';
import { CompanyIntelService } from './company-intel.service';

type IntelJob = PgBoss.JobWithMetadata<
  JobAgentJobPayload & {
    payload?: {
      companyId?: string;
      jobPostingId?: string | null;
    };
  }
>;

@Injectable()
export class IntelHandler {
  private readonly logger = new Logger(IntelHandler.name);
  private readonly workerId = `worker-${process.pid}`;

  constructor(
    private readonly pgBoss: PgBossService,
    private readonly tasks: BackgroundTasksService,
    private readonly companyIntel: CompanyIntelService,
  ) {}

  async register(concurrency: number) {
    const options = {
      batchSize: 1,
      pollingIntervalSeconds: 2,
      includeMetadata: true as const,
    };

    const handler = async (jobs: IntelJob[]) => {
      for (const job of jobs) {
        await this.handle(job);
      }
    };

    for (let i = 0; i < concurrency; i += 1) {
      await this.pgBoss.work(JOB_AGENT_QUEUES.intel, options, handler);
    }

    this.logger.log(`Registered intel handler (concurrency=${concurrency})`);
  }

  private async handle(job: IntelJob) {
    const backgroundTaskId = job.data?.backgroundTaskId;
    const companyId = job.data?.payload?.companyId;
    if (!backgroundTaskId || !companyId) {
      this.logger.warn(`Intel job ${job.id} missing required payload`);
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
      const result = await this.companyIntel.refreshIntel({
        companyId,
        jobPostingId: job.data.payload?.jobPostingId,
        requestedBy: job.data.userId,
        backgroundTaskId,
      });

      await this.tasks.markSucceeded({
        backgroundTaskId,
        executionId: execution.id,
        result: {
          companyId: result.id,
          potentialDepartments: result.potentialEmployeesByDepartment.length,
          verifiedDepartments: result.verifiedReferralsByDepartment.length,
          contacts: result.contacts.length,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Intel handler failed';
      await this.tasks.markFailed({
        backgroundTaskId,
        executionId: execution.id,
        error: message,
      });
      throw error;
    }
  }
}
