import { Module, forwardRef } from '@nestjs/common';
import { JobAgentModule } from '../job-agent/job-agent.module';
import { GmailService } from './gmail.service';
import { OutreachController } from './outreach.controller';
import { OutreachService } from './outreach.service';

@Module({
  imports: [forwardRef(() => JobAgentModule)],
  controllers: [OutreachController],
  providers: [OutreachService, GmailService],
  exports: [OutreachService, GmailService],
})
export class OutreachModule {}
