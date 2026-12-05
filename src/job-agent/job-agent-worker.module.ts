import { Module } from '@nestjs/common';
import { AgentsRuntimeModule } from '../agents/agents-runtime.module';
import { CompanyIntelModule } from '../company-intel/company-intel.module';
import { JobAgentModule } from './job-agent.module';
import { OutreachModule } from '../outreach/outreach.module';
import { AgentHandler } from './workers/handlers/agent.handler';
import { DiscoverHandler } from './workers/handlers/discover.handler';
import { FollowupHandler } from './workers/handlers/followup.handler';
import { MaintainHandler } from './workers/handlers/maintain.handler';
import { PipelineHandler } from './workers/handlers/pipeline.handler';
import { PrepareHandler } from './workers/handlers/prepare.handler';
import { WorkerRegistryService } from './workers/worker-registry.service';

@Module({
  imports: [
    JobAgentModule,
    CompanyIntelModule,
    AgentsRuntimeModule,
    OutreachModule,
  ],
  providers: [
    MaintainHandler,
    DiscoverHandler,
    PipelineHandler,
    PrepareHandler,
    AgentHandler,
    FollowupHandler,
    WorkerRegistryService,
  ],
})
export class JobAgentWorkerModule {}

