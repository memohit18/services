import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import PgBoss from 'pg-boss';
import {
  ALL_JOB_AGENT_QUEUES,
  type JobAgentQueueName,
} from './queue.constants';

@Injectable()
export class PgBossService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PgBossService.name);
  private boss: PgBoss | null = null;
  private started = false;

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit() {
    await this.start();
  }

  async onModuleDestroy() {
    await this.stop();
  }

  isStarted() {
    return this.started;
  }

  getBoss(): PgBoss {
    if (!this.boss || !this.started) {
      throw new Error('pg-boss is not started');
    }
    return this.boss;
  }

  async start() {
    if (this.started && this.boss) return this.boss;

    const databaseUrl = this.configService.get<string>('DATABASE_URL');
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is not configured');
    }

    const schema =
      this.configService.get<string>('jobAgent.pgbossSchema') ?? 'pgboss';

    const boss = new PgBoss({
      connectionString: databaseUrl,
      schema,
      // Own pool — do not share Prisma's adapter pool.
      max: 4,
      application_name: 'thinktank-pg-boss',
      migrate: true,
      supervise: true,
      schedule: true,
    });

    boss.on('error', (error) => {
      this.logger.error(`pg-boss error: ${error.message}`, error.stack);
    });

    await boss.start();

    for (const queueName of ALL_JOB_AGENT_QUEUES) {
      await boss.createQueue(queueName, {
        name: queueName,
        retryLimit: 5,
        retryDelay: 30,
        retryBackoff: true,
      });
    }

    this.boss = boss;
    this.started = true;
    this.logger.log(
      `pg-boss started (schema=${schema}, queues=${ALL_JOB_AGENT_QUEUES.join(',')})`,
    );
    return boss;
  }

  async stop() {
    if (!this.boss) return;
    const boss = this.boss;
    this.boss = null;
    this.started = false;
    await boss.stop({ graceful: true, timeout: 15_000 });
    this.logger.log('pg-boss stopped');
  }

  async send(
    queueName: JobAgentQueueName,
    data: object,
    options?: PgBoss.SendOptions,
  ) {
    return this.getBoss().send(queueName, data, options ?? {});
  }

  async cancel(queueName: JobAgentQueueName, jobId: string) {
    await this.getBoss().cancel(queueName, jobId);
  }

  async schedule(
    queueName: JobAgentQueueName,
    cron: string,
    data?: object,
    options?: PgBoss.ScheduleOptions,
  ) {
    await this.getBoss().schedule(queueName, cron, data ?? {}, options);
  }

  async work<T extends object>(
    queueName: JobAgentQueueName,
    options: PgBoss.WorkOptions & { includeMetadata: true },
    handler: PgBoss.WorkWithMetadataHandler<T>,
  ): Promise<string>;
  async work<T extends object>(
    queueName: JobAgentQueueName,
    options: PgBoss.WorkOptions,
    handler: PgBoss.WorkHandler<T>,
  ): Promise<string>;
  async work<T extends object>(
    queueName: JobAgentQueueName,
    options: PgBoss.WorkOptions,
    handler: PgBoss.WorkHandler<T> | PgBoss.WorkWithMetadataHandler<T>,
  ) {
    return this.getBoss().work(
      queueName,
      options as PgBoss.WorkOptions,
      handler as PgBoss.WorkHandler<T>,
    );
  }
}
