import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JobAgentWorkerModule } from './job-agent/job-agent-worker.module';
import { PrismaModule } from './prisma/prisma.module';
import { QueueModule } from './queue/queue.module';
import configuration from './config/configuration';

/**
 * Worker process module: queue + job handlers only (no HTTP controllers).
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      load: [configuration],
    }),
    PrismaModule,
    QueueModule,
    JobAgentWorkerModule,
  ],
})
export class WorkerModule {}
