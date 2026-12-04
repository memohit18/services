import { Module, forwardRef } from '@nestjs/common';
import { CompanyIntelModule } from '../company-intel/company-intel.module';
import { OutreachModule } from '../outreach/outreach.module';
import { ApplicationsController } from './applications/applications.controller';
import { ApplicationsService } from './applications/applications.service';
import { ChannelResolveService } from './applications/channel-resolve.service';
import { AshbyConnector } from './connectors/ashby.connector';
import { ConnectorRegistry } from './connectors/connector.registry';
import { GmailAlertsConnector } from './connectors/gmail-alerts.connector';
import { GreenhouseConnector } from './connectors/greenhouse.connector';
import { SafeFetchService } from './connectors/http-safe-fetch';
import { LeverConnector } from './connectors/lever.connector';
import { ManualConnector } from './connectors/manual.connector';
import { JobsController } from './jobs/jobs.controller';
import { JobsService } from './jobs/jobs.service';
import { MatchingService } from './matching/matching.service';
import { NormalizeService } from './pipelines/normalize.service';
import { PipelineService } from './pipelines/pipeline.service';
import { SourcesController } from './sources/sources.controller';
import { SourcesService } from './sources/sources.service';
import { DiscoveryPulseService } from './discovery/discovery-pulse.service';
import { BackgroundTasksController } from './tasks/tasks.controller';
import { BackgroundTasksService } from './tasks/tasks.service';

@Module({
  imports: [OutreachModule, forwardRef(() => CompanyIntelModule)],
  controllers: [
    BackgroundTasksController,
    SourcesController,
    JobsController,
    ApplicationsController,
  ],
  providers: [
    BackgroundTasksService,
    SourcesService,
    JobsService,
    NormalizeService,
    MatchingService,
    PipelineService,
    SafeFetchService,
    ManualConnector,
    GreenhouseConnector,
    LeverConnector,
    AshbyConnector,
    GmailAlertsConnector,
    ConnectorRegistry,
    ChannelResolveService,
    ApplicationsService,
    DiscoveryPulseService,
  ],
  exports: [
    BackgroundTasksService,
    SourcesService,
    JobsService,
    NormalizeService,
    MatchingService,
    PipelineService,
    ConnectorRegistry,
    ChannelResolveService,
    ApplicationsService,
    DiscoveryPulseService,
  ],
})
export class JobAgentModule {}
