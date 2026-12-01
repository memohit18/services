import { Module } from '@nestjs/common';
import { CompanyIntelModule } from '../company-intel/company-intel.module';
import { JobAgentModule } from '../job-agent/job-agent.module';
import { OutreachModule } from '../outreach/outreach.module';
import { AgentRuntimeService } from './agent-runtime.service';
import { AgentToolsService } from './agent-tools.service';

/**
 * Lean runtime module for the job-agent worker process.
 * Avoids CareerModule/Uploads/R2 so worker boot stays lightweight.
 */
@Module({
  imports: [JobAgentModule, CompanyIntelModule, OutreachModule],
  providers: [AgentToolsService, AgentRuntimeService],
  exports: [AgentToolsService, AgentRuntimeService],
})
export class AgentsRuntimeModule {}
