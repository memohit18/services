import { Module } from '@nestjs/common';
import { AshbyConnector } from './connectors/ashby.connector';
import { ConnectorRegistry } from './connectors/connector.registry';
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
import { BackgroundTasksController } from './tasks/tasks.controller';
import { BackgroundTasksService } from './tasks/tasks.service';

@Module({
  controllers: [
    BackgroundTasksController,
    SourcesController,
    JobsController,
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
    ConnectorRegistry,
  ],
  exports: [
    BackgroundTasksService,
    SourcesService,
    JobsService,
    NormalizeService,
    MatchingService,
    PipelineService,
    ConnectorRegistry,
  ],
})
export class JobAgentModule {}
