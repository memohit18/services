import { Module } from '@nestjs/common';
import { AgentOrchestratorService } from './agent-orchestrator.service';
import { AgentRegistry } from './agent.registry';
import { AgentsController } from './agents.controller';

@Module({
  controllers: [AgentsController],
  providers: [AgentRegistry, AgentOrchestratorService],
  exports: [AgentRegistry, AgentOrchestratorService],
})
export class AgentsModule {}
