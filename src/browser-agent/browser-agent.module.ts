import { Module } from '@nestjs/common';
import { BrowserAgentController } from './browser-agent.controller';
import { BrowserAgentService } from './browser-agent.service';

@Module({
  controllers: [BrowserAgentController],
  providers: [BrowserAgentService],
  exports: [BrowserAgentService],
})
export class BrowserAgentModule {}
