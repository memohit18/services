import { Module } from '@nestjs/common';
import { JobAgentModule } from '../job-agent/job-agent.module';
import { AgentOrchestratorService } from './agent-orchestrator.service';
import { AgentRegistry } from './agent.registry';
import { AgentsController } from './agents.controller';
import { AgentsRuntimeModule } from './agents-runtime.module';

@Module({
  imports: [JobAgentModule, AgentsRuntimeModule],
  controllers: [AgentsController],
  providers: [AgentRegistry, AgentOrchestratorService],
  exports: [AgentRegistry, AgentOrchestratorService, AgentsRuntimeModule],
})
export class AgentsModule {}
