import { Module } from '@nestjs/common';
import { CareerModule } from '../career/career.module';
import { CompanyIntelModule } from '../company-intel/company-intel.module';
import { JobAgentModule } from '../job-agent/job-agent.module';
import { OutreachModule } from '../outreach/outreach.module';
import { AgentOrchestratorService } from './agent-orchestrator.service';
import { AgentRegistry } from './agent.registry';
import { AgentRuntimeService } from './agent-runtime.service';
import { AgentToolsService } from './agent-tools.service';
import { AgentsController } from './agents.controller';

@Module({
  imports: [JobAgentModule, CareerModule, CompanyIntelModule, OutreachModule],
  controllers: [AgentsController],
  providers: [
    AgentRegistry,
    AgentOrchestratorService,
    AgentToolsService,
    AgentRuntimeService,
  ],
  exports: [
    AgentRegistry,
    AgentOrchestratorService,
    AgentToolsService,
    AgentRuntimeService,
  ],
})
export class AgentsModule {}
