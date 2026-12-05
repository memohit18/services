import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntelHandler } from '../../company-intel/intel.handler';
import { PgBossService } from '../../queue/pg-boss.service';
import { JOB_AGENT_QUEUES } from '../../queue/queue.constants';
import { BACKGROUND_TASK_TYPES } from '../job-agent.constants';
import { AgentHandler } from './handlers/agent.handler';
import { DiscoverHandler } from './handlers/discover.handler';
import { FollowupHandler } from './handlers/followup.handler';
import { MaintainHandler } from './handlers/maintain.handler';
import { PipelineHandler } from './handlers/pipeline.handler';
import { PrepareHandler } from './handlers/prepare.handler';

@Injectable()
export class WorkerRegistryService implements OnModuleInit {
  private readonly logger = new Logger(WorkerRegistryService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly pgBoss: PgBossService,
    private readonly maintainHandler: MaintainHandler,
    private readonly discoverHandler: DiscoverHandler,
    private readonly pipelineHandler: PipelineHandler,
    private readonly intelHandler: IntelHandler,
    private readonly prepareHandler: PrepareHandler,
    private readonly agentHandler: AgentHandler,
    private readonly followupHandler: FollowupHandler,
  ) {}

  async onModuleInit() {
    const configured = Number(
      this.configService.get<number>('jobAgent.workerConcurrency'),
    );
    const concurrency =
      Number.isFinite(configured) && configured >= 1
        ? Math.floor(configured)
        : 2;

    await this.maintainHandler.register(concurrency);
    await this.discoverHandler.register(concurrency);
    await this.pipelineHandler.register(concurrency);
    await this.intelHandler.register(concurrency);
    await this.prepareHandler.register(concurrency);
    await this.agentHandler.register(concurrency);
    await this.followupHandler.register(concurrency);

    const cronRaw = this.configService.get<string>('jobAgent.maintainCron');
    const cron =
      cronRaw && cronRaw.trim() ? cronRaw.trim() : '*/15 * * * *';

    await this.pgBoss.schedule(
      JOB_AGENT_QUEUES.maintain,
      cron,
      {
        type: BACKGROUND_TASK_TYPES.maintain,
        payload: { reason: 'scheduled-tick' },
        __scheduled: true,
      },
      { tz: 'UTC' },
    );

    this.logger.log(
      `Job-agent workers registered; maintain cron=${cron}`,
    );
  }
}
