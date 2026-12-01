import { Module } from '@nestjs/common';
import { GmailService } from './gmail.service';
import { OutreachController } from './outreach.controller';
import { OutreachService } from './outreach.service';

@Module({
  controllers: [OutreachController],
  providers: [OutreachService, GmailService],
  exports: [OutreachService, GmailService],
})
export class OutreachModule {}
