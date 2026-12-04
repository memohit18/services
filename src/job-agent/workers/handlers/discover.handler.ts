import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type PgBoss from 'pg-boss';
import { htmlToPlainText } from '../../../common/utils/html-to-plain-text';
import { PrismaService } from '../../../prisma/prisma.service';
import { PgBossService } from '../../../queue/pg-boss.service';
import { JOB_AGENT_QUEUES } from '../../../queue/queue.constants';
import { ConnectorRegistry } from '../../connectors/connector.registry';
import type { DiscoveredListing } from '../../connectors/connector.types';
import {
  summarizeValidationReasons,
  validateListingForFeed,
} from '../../connectors/gmail-alerts.validate';
import { DiscoveryPulseService } from '../../discovery/discovery-pulse.service';
import {
  classifyForUser,
  loadUserEligibilityContext,
  type UserEligibilityContext,
} from '../../pipelines/eligibility-context';
import { buildJobFingerprint } from '../../pipelines/fingerprint.util';
import { PipelineService } from '../../pipelines/pipeline.service';
import { BackgroundTasksService } from '../../tasks/tasks.service';
import type { JobAgentJobPayload } from '../../types/job-payloads';

type DiscoverJob = PgBoss.JobWithMetadata<
  JobAgentJobPayload & {
    payload?: {
      connectionId?: string;
      syncRunId?: string;
      sourceKey?: string;
    };
  }
>;

@Injectable()
export class DiscoverHandler {
  private readonly logger = new Logger(DiscoverHandler.name);
  private readonly workerId = `worker-${process.pid}`;

  constructor(
    private readonly pgBoss: PgBossService,
    private readonly tasks: BackgroundTasksService,
    private readonly prisma: PrismaService,
    private readonly connectors: ConnectorRegistry,
    private readonly pipeline: PipelineService,
    private readonly discoveryPulse: DiscoveryPulseService,
  ) {}

  async register(concurrency: number) {
    const options = {
      batchSize: 1,
      pollingIntervalSeconds: 2,
      includeMetadata: true as const,
    };

    const handler = async (jobs: DiscoverJob[]) => {
      for (const job of jobs) {
        await this.handle(job);
      }
    };

    for (let i = 0; i < concurrency; i += 1) {
      await this.pgBoss.work(JOB_AGENT_QUEUES.discover, options, handler);
    }

    this.logger.log(
      `Registered discover handler (concurrency=${concurrency})`,
    );
  }

  private async handle(job: DiscoverJob) {
    const backgroundTaskId = job.data?.backgroundTaskId;
    const connectionId = job.data?.payload?.connectionId;
    const syncRunId = job.data?.payload?.syncRunId;

    if (!backgroundTaskId || !connectionId || !syncRunId) {
      this.logger.warn(`Discover job ${job.id} missing required payload fields`);
      return;
    }

    const attempt =
      typeof job.retryCount === 'number' ? job.retryCount + 1 : 1;

    const { execution } = await this.tasks.markRunning({
      backgroundTaskId,
      pgBossJobId: job.id,
      workerId: this.workerId,
      attempt,
    });

    await this.prisma.jobSourceSyncRun.update({
      where: { id: syncRunId },
      data: { status: 'running', startedAt: new Date(), error: null },
    });

    try {
      const connection = await this.prisma.userJobSourceConnection.findUnique({
        where: { id: connectionId },
        include: { sourceDefinition: true },
      });

      if (!connection) {
        throw new Error('Source connection not found');
      }

      const connector = this.connectors.get(connection.sourceDefinition.key);
      if (!connector) {
        throw new Error(
          `No connector registered for source ${connection.sourceDefinition.key}`,
        );
      }

      const syncResult = await connector.sync({
        connectionId: connection.id,
        userId: connection.userId,
        sourceKey: connection.sourceDefinition.key,
        configJson: connection.configJson as Record<string, unknown> | null,
      });

      const eligibilityCtx = await loadUserEligibilityContext(
        this.prisma,
        connection.userId,
      );

      let upserted = 0;
      let rejected = 0;
      const rejectionReasons: string[] = [];
      const postingIds: string[] = [];
      for (const listing of syncResult.listings) {
        // Final double-check before Jobs feed / pipeline enqueue.
        const gate = validateListingForFeed(listing, {
          sourceKey: connection.sourceDefinition.key,
        });
        if (!gate.ok) {
          rejected += 1;
          rejectionReasons.push(gate.reason);
          this.logger.warn(
            `Feed validation rejected listing source=${connection.sourceDefinition.key} title="${listing.title}" reason=${gate.reason}`,
          );
          continue;
        }

        const postingId = await this.upsertListing(
          connection,
          listing,
          eligibilityCtx,
        );
        postingIds.push(postingId);
        upserted += 1;
      }

      const reasonCounts = summarizeValidationReasons(rejectionReasons);
      this.discoveryPulse.recordValidation({
        sourceKey: connection.sourceDefinition.key,
        fetched: syncResult.listings.length,
        accepted: upserted,
        rejected,
        reasons: reasonCounts,
      });

      for (const postingId of postingIds) {
        await this.pipeline.enqueueAfterDiscover({
          userId: connection.userId,
          jobPostingId: postingId,
        });
      }

      await this.prisma.jobSourceSyncRun.update({
        where: { id: syncRunId },
        data: {
          status: 'succeeded',
          finishedAt: new Date(),
          pagesFetched: syncResult.pagesFetched,
          listingsFetched: syncResult.listings.length,
          listingsUpserted: upserted,
        },
      });

      await this.prisma.userJobSourceConnection.update({
        where: { id: connection.id },
        data: {
          healthStatus: 'healthy',
          lastSuccessAt: new Date(),
          lastError: null,
          lastErrorAt: null,
          discoveredCount: { increment: upserted },
        },
      });

      const result = {
        ok: true,
        syncRunId,
        connectionId,
        pagesFetched: syncResult.pagesFetched,
        listingsFetched: syncResult.listings.length,
        listingsUpserted: upserted,
        listingsRejected: rejected,
        rejectionReasons: reasonCounts,
        pipelineEnqueued: postingIds.length,
        validationGate: true,
      };

      await this.tasks.markSucceeded({
        backgroundTaskId,
        executionId: execution.id,
        result,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Discover handler failed';

      await this.prisma.jobSourceSyncRun.update({
        where: { id: syncRunId },
        data: {
          status: 'failed',
          finishedAt: new Date(),
          error: message,
        },
      });

      if (connectionId) {
        await this.prisma.userJobSourceConnection.update({
          where: { id: connectionId },
          data: {
            healthStatus: 'error',
            lastErrorAt: new Date(),
            lastError: message,
          },
        });
      }

      await this.tasks.markFailed({
        backgroundTaskId,
        executionId: execution.id,
        error: message,
      });
      throw error;
    }
  }

  private async upsertListing(
    connection: {
      id: string;
      userId: string;
      sourceDefinitionId: string;
    },
    listing: DiscoveredListing,
    eligibilityCtx: UserEligibilityContext,
  ): Promise<string> {
    const descriptionText = htmlToPlainText(listing.descriptionText);
    const eligibility = classifyForUser(
      {
        locationText: listing.locationText,
        descriptionText,
      },
      eligibilityCtx,
    );

    const fingerprint = buildJobFingerprint({
      title: listing.title,
      companyName: listing.companyName,
      applyUrl: listing.applyUrl,
      sourceUrl: listing.sourceUrl,
      remoteClass: listing.remoteClass ?? eligibility.remoteClass,
    });

    const status =
      eligibility.geoEligibility === 'ineligible' ? 'rejected' : 'active';

    const jobPostingId = await this.prisma.$transaction(async (tx) => {
      const jobPosting = await tx.jobPosting.upsert({
        where: { fingerprint },
        create: {
          fingerprint,
          title: listing.title,
          companyName: listing.companyName,
          employmentType: listing.employmentType ?? 'full_time',
          remoteClass: listing.remoteClass ?? eligibility.remoteClass,
          geoEligibility: eligibility.geoEligibility,
          geoNotes: eligibility.geoNotes,
          locationText: listing.locationText,
          descriptionText,
          applyUrl: listing.applyUrl,
          sourceUrl: listing.sourceUrl,
          status,
        },
        update: {
          title: listing.title,
          companyName: listing.companyName,
          remoteClass: listing.remoteClass ?? eligibility.remoteClass,
          geoEligibility: eligibility.geoEligibility,
          geoNotes: eligibility.geoNotes,
          locationText: listing.locationText,
          descriptionText,
          applyUrl: listing.applyUrl,
          sourceUrl: listing.sourceUrl,
          status,
        },
      });

      await tx.jobPostingSource.upsert({
        where: {
          sourceDefinitionId_externalId: {
            sourceDefinitionId: connection.sourceDefinitionId,
            externalId: listing.externalId,
          },
        },
        create: {
          jobPostingId: jobPosting.id,
          sourceDefinitionId: connection.sourceDefinitionId,
          connectionId: connection.id,
          externalId: listing.externalId,
          sourceUrl: listing.sourceUrl,
        },
        update: {
          jobPostingId: jobPosting.id,
          connectionId: connection.id,
          sourceUrl: listing.sourceUrl,
        },
      });

      await tx.jobRawListing.upsert({
        where: {
          connectionId_externalId: {
            connectionId: connection.id,
            externalId: listing.externalId,
          },
        },
        create: {
          connectionId: connection.id,
          externalId: listing.externalId,
          payloadJson: listing.payload as Prisma.InputJsonValue,
          sourceUrl: listing.sourceUrl,
          processedAt: new Date(),
          jobPostingId: jobPosting.id,
        },
        update: {
          payloadJson: listing.payload as Prisma.InputJsonValue,
          sourceUrl: listing.sourceUrl,
          processedAt: new Date(),
          jobPostingId: jobPosting.id,
        },
      });

      await tx.jobMatch.upsert({
        where: {
          userId_jobPostingId: {
            userId: connection.userId,
            jobPostingId: jobPosting.id,
          },
        },
        create: {
          userId: connection.userId,
          jobPostingId: jobPosting.id,
          recommendation:
            eligibility.geoEligibility === 'eligible' ? 'maybe' : 'skip',
          rationale: eligibility.geoNotes,
          scoreTotal: eligibility.geoEligibility === 'eligible' ? 50 : 0,
        },
        update: {
          recommendation:
            eligibility.geoEligibility === 'eligible' ? 'maybe' : 'skip',
          rationale: eligibility.geoNotes,
        },
      });

      return jobPosting.id;
    });

    return jobPostingId;
  }
}
