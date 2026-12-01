import { Injectable, Logger } from '@nestjs/common';
import type PgBoss from 'pg-boss';
import { AgentRuntimeService } from '../../../agents/agent-runtime.service';
import { PgBossService } from '../../../queue/pg-boss.service';
import { JOB_AGENT_QUEUES } from '../../../queue/queue.constants';
import { BACKGROUND_TASK_TYPES } from '../../job-agent.constants';
import { BackgroundTasksService } from '../../tasks/tasks.service';
import type { JobAgentJobPayload } from '../../types/job-payloads';

type AgentJob = PgBoss.JobWithMetadata<
  JobAgentJobPayload & {
    payload?: {
      executionId?: string;
      mode?: 'run' | 'resume';
    };
  }
>;

@Injectable()
export class AgentHandler {
  private readonly logger = new Logger(AgentHandler.name);
  private readonly workerId = `worker-${process.pid}`;

  constructor(
    private readonly pgBoss: PgBossService,
    private readonly tasks: BackgroundTasksService,
    private readonly runtime: AgentRuntimeService,
  ) {}

  async register(concurrency: number) {
    const options = {
      batchSize: 1,
      pollingIntervalSeconds: 2,
      includeMetadata: true as const,
    };

    const handler = async (jobs: AgentJob[]) => {
      for (const job of jobs) {
        await this.handle(job);
      }
    };

    for (let i = 0; i < concurrency; i += 1) {
      await this.pgBoss.work(JOB_AGENT_QUEUES.agent, options, handler);
    }

    this.logger.log(`Registered agent handler (concurrency=${concurrency})`);
  }

  private async handle(job: AgentJob) {
    const backgroundTaskId = job.data?.backgroundTaskId;
    const executionId = job.data?.payload?.executionId;
    if (!backgroundTaskId || !executionId) {
      this.logger.warn(`Agent job ${job.id} missing required payload`);
      return;
    }

    if (job.data?.type && job.data.type !== BACKGROUND_TASK_TYPES.agent) {
      this.logger.warn(`Unexpected agent job type ${job.data.type}`);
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
      const result = await this.runtime.runExecution(executionId);
      if (result.status === 'failed') {
        await this.tasks.markFailed({
          backgroundTaskId,
          executionId: execution.id,
          error: result.error || 'Agent execution failed',
        });
        // Do not rethrow — logical step failure is persisted; resume is explicit.
        return;
      }
      await this.tasks.markSucceeded({
        backgroundTaskId,
        executionId: execution.id,
        result: {
          agentExecutionId: executionId,
          status: result.status,
          log: result.log.slice(-20),
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Agent handler failed';
      await this.tasks.markFailed({
        backgroundTaskId,
        executionId: execution.id,
        error: message,
      });
      throw error;
    }
  }
}
