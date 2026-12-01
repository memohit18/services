import { Module } from '@nestjs/common';
import { JobAgentModule } from './job-agent.module';
import { DiscoverHandler } from './workers/handlers/discover.handler';
import { MaintainHandler } from './workers/handlers/maintain.handler';
import { WorkerRegistryService } from './workers/worker-registry.service';

@Module({
  imports: [JobAgentModule],
  providers: [MaintainHandler, DiscoverHandler, WorkerRegistryService],
})
export class JobAgentWorkerModule {}
