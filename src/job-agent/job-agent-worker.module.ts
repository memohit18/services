import { Module } from '@nestjs/common';
import { CompanyIntelModule } from '../company-intel/company-intel.module';
import { JobAgentModule } from './job-agent.module';
import { DiscoverHandler } from './workers/handlers/discover.handler';
import { MaintainHandler } from './workers/handlers/maintain.handler';
import { PipelineHandler } from './workers/handlers/pipeline.handler';
import { PrepareHandler } from './workers/handlers/prepare.handler';
import { WorkerRegistryService } from './workers/worker-registry.service';

@Module({
  imports: [JobAgentModule, CompanyIntelModule],
  providers: [
    MaintainHandler,
    DiscoverHandler,
    PipelineHandler,
    PrepareHandler,
    WorkerRegistryService,
  ],
})
export class JobAgentWorkerModule {}
