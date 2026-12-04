import { Module } from '@nestjs/common';
import { JobAgentModule } from '../job-agent/job-agent.module';
import { ApolloClient } from './apollo.client';
import { CompanyIntelController } from './company-intel.controller';
import { CompanyIntelService } from './company-intel.service';
import { IntelHandler } from './intel.handler';
import { ProviderUsageService } from './provider-usage.service';

@Module({
  imports: [JobAgentModule],
  controllers: [CompanyIntelController],
  providers: [
    ApolloClient,
    CompanyIntelService,
    ProviderUsageService,
    IntelHandler,
  ],
  exports: [
    ApolloClient,
    CompanyIntelService,
    ProviderUsageService,
    IntelHandler,
  ],
})
export class CompanyIntelModule {}
