import { Module } from '@nestjs/common';
import { AgentsRuntimeModule } from '../agents/agents-runtime.module';
import { CompanyIntelModule } from '../company-intel/company-intel.module';
import { JobAgentModule } from './job-agent.module';
import { AgentHandler } from './workers/handlers/agent.handler';
import { DiscoverHandler } from './workers/handlers/discover.handler';
import { MaintainHandler } from './workers/handlers/maintain.handler';
import { PipelineHandler } from './workers/handlers/pipeline.handler';
import { PrepareHandler } from './workers/handlers/prepare.handler';
import { WorkerRegistryService } from './workers/worker-registry.service';

@Module({
  imports: [JobAgentModule, CompanyIntelModule, AgentsRuntimeModule],
  providers: [
    MaintainHandler,
    DiscoverHandler,
    PipelineHandler,
    PrepareHandler,
    AgentHandler,
    WorkerRegistryService,
  ],
})
export class JobAgentWorkerModule {}

