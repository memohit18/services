import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { htmlToPlainText } from '../../common/utils/html-to-plain-text';
import { PrismaService } from '../../prisma/prisma.service';
import { MatchingService } from '../matching/matching.service';
import { classifyEligibility } from '../pipelines/eligibility.util';
import { buildJobFingerprint } from '../pipelines/fingerprint.util';
import { PipelineService } from '../pipelines/pipeline.service';
import { ImportJobDto } from './dto/import-job.dto';

const MANUAL_SOURCE_KEY = 'manual';

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pipeline: PipelineService,
    private readonly matching: MatchingService,
  ) {}

  async listForUser(
    userId: string,
    query: { page?: number; limit?: number; status?: string },
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const where: Prisma.JobMatchWhereInput = {
      userId,
      ...(query.status
        ? { jobPosting: { status: query.status } }
        : {}),
    };

    const [total, matches] = await Promise.all([
      this.prisma.jobMatch.count({ where }),
      this.prisma.jobMatch.findMany({
        where,
        orderBy: [{ scoreTotal: 'desc' }, { updatedAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          jobPosting: {
            include: {
              sources: {
                include: {
                  sourceDefinition: {
                    select: { key: true, name: true },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    return {
      items: matches.map((match) => withPlainDescription(match)),
      total,
      page,
      limit,
    };
  }

  async getForUser(userId: string, jobPostingId: string) {
    const match = await this.prisma.jobMatch.findUnique({
      where: {
        userId_jobPostingId: { userId, jobPostingId },
      },
      include: {
        jobPosting: {
          include: {
            sources: {
              include: {
                sourceDefinition: true,
              },
            },
            company: true,
          },
        },
      },
    });

    if (!match) {
      throw new NotFoundException('Job not found for user');
    }

    return withPlainDescription(match);
  }

  async importManual(userId: string, dto: ImportJobDto) {
    const definition = await this.prisma.jobSourceDefinition.findUnique({
      where: { key: MANUAL_SOURCE_KEY },
    });
    if (!definition) {
      throw new NotFoundException('Manual source definition missing');
    }

    const connection = await this.prisma.userJobSourceConnection.upsert({
      where: {
        userId_sourceDefinitionId_name: {
          userId,
          sourceDefinitionId: definition.id,
          name: 'default',
        },
      },
      create: {
        userId,
        sourceDefinitionId: definition.id,
        name: 'default',
        enabled: true,
        healthStatus: 'healthy',
      },
      update: {},
    });

    const descriptionText = htmlToPlainText(dto.descriptionText);
    const title = dto.title?.trim() || inferTitle(descriptionText);
    const companyName =
      dto.companyName?.trim() || inferCompany(descriptionText) || 'Unknown';
    const sourceUrl = dto.sourceUrl ?? dto.applyUrl ?? null;
    const applyUrl = dto.applyUrl ?? dto.sourceUrl ?? null;

    const eligibility = classifyEligibility({
      locationText: dto.locationText,
      descriptionText,
      remoteOnly: true,
    });

    const fingerprint = buildJobFingerprint({
      title,
      companyName,
      applyUrl,
      sourceUrl,
      remoteClass: eligibility.remoteClass,
    });

    const externalId =
      sourceUrl ||
      createHash('sha256')
        .update(`${userId}:${fingerprint}:${Date.now()}`)
        .digest('hex')
        .slice(0, 32);

    const posting = await this.prisma.$transaction(async (tx) => {
      const jobPosting = await tx.jobPosting.upsert({
        where: { fingerprint },
        create: {
          fingerprint,
          title,
          companyName,
          employmentType: 'full_time',
          remoteClass: eligibility.remoteClass,
          geoEligibility: eligibility.geoEligibility,
          geoNotes: eligibility.geoNotes,
          locationText: dto.locationText,
          descriptionText,
          applyUrl,
          sourceUrl,
          status:
            eligibility.geoEligibility === 'ineligible' ? 'rejected' : 'active',
        },
        update: {
          title,
          companyName,
          remoteClass: eligibility.remoteClass,
          geoEligibility: eligibility.geoEligibility,
          geoNotes: eligibility.geoNotes,
          locationText: dto.locationText,
          descriptionText,
          applyUrl,
          sourceUrl,
          status:
            eligibility.geoEligibility === 'ineligible' ? 'rejected' : 'active',
        },
      });

      await tx.jobPostingSource.upsert({
        where: {
          sourceDefinitionId_externalId: {
            sourceDefinitionId: definition.id,
            externalId,
          },
        },
        create: {
          jobPostingId: jobPosting.id,
          sourceDefinitionId: definition.id,
          connectionId: connection.id,
          externalId,
          sourceUrl,
        },
        update: {
          jobPostingId: jobPosting.id,
          connectionId: connection.id,
          sourceUrl,
        },
      });

      await tx.jobRawListing.upsert({
        where: {
          connectionId_externalId: {
            connectionId: connection.id,
            externalId,
          },
        },
        create: {
          connectionId: connection.id,
          externalId,
          payloadJson: dto as unknown as Prisma.InputJsonValue,
          sourceUrl,
          processedAt: new Date(),
          jobPostingId: jobPosting.id,
        },
        update: {
          payloadJson: dto as unknown as Prisma.InputJsonValue,
          sourceUrl,
          processedAt: new Date(),
          jobPostingId: jobPosting.id,
        },
      });

      await tx.jobMatch.upsert({
        where: {
          userId_jobPostingId: {
            userId,
            jobPostingId: jobPosting.id,
          },
        },
        create: {
          userId,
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

      await tx.userJobSourceConnection.update({
        where: { id: connection.id },
        data: {
          healthStatus: 'healthy',
          lastSuccessAt: new Date(),
          lastError: null,
          discoveredCount: { increment: 1 },
        },
      });

      return jobPosting;
    });

    const task = await this.pipeline.enqueue(userId, posting.id, 'full');
    const match = await this.getForUser(userId, posting.id);
    return { ...match, pipelineTaskId: task.id };
  }

  async enqueueValidate(userId: string, jobPostingId: string) {
    await this.ensureUserCanAccess(userId, jobPostingId);
    const task = await this.pipeline.enqueue(userId, jobPostingId, 'validate');
    return { taskId: task.id, jobPostingId, stage: 'validate' };
  }

  async enqueueMatch(userId: string, jobPostingId: string) {
    await this.ensureUserCanAccess(userId, jobPostingId);
    const task = await this.pipeline.enqueue(userId, jobPostingId, 'match');
    return { taskId: task.id, jobPostingId, stage: 'match' };
  }

  async matchNow(userId: string, jobPostingId: string) {
    await this.ensureUserCanAccess(userId, jobPostingId);
    return this.matching.matchForUser(userId, jobPostingId);
  }

  private async ensureUserCanAccess(userId: string, jobPostingId: string) {
    const match = await this.prisma.jobMatch.findUnique({
      where: {
        userId_jobPostingId: { userId, jobPostingId },
      },
      select: { id: true },
    });
    if (!match) {
      // Allow validate/match after import even if match row missing: ensure posting exists
      // and create a placeholder match ownership for the user.
      const posting = await this.prisma.jobPosting.findUnique({
        where: { id: jobPostingId },
        select: { id: true },
      });
      if (!posting) {
        throw new NotFoundException('Job posting not found');
      }
      await this.prisma.jobMatch.upsert({
        where: {
          userId_jobPostingId: { userId, jobPostingId },
        },
        create: {
          userId,
          jobPostingId,
          recommendation: 'maybe',
          scoreTotal: 0,
        },
        update: {},
      });
    }
  }
}

function withPlainDescription<
  T extends { jobPosting?: { descriptionText?: string | null } | null },
>(match: T): T {
  if (!match.jobPosting) return match;
  return {
    ...match,
    jobPosting: {
      ...match.jobPosting,
      descriptionText: htmlToPlainText(match.jobPosting.descriptionText),
    },
  };
}

function inferTitle(description: string) {
  const firstLine = description.split('\n').map((line) => line.trim()).find(Boolean);
  if (!firstLine) return 'Imported role';
  return firstLine.slice(0, 120);
}

function inferCompany(description: string) {
  const match = description.match(/\bat\s+([A-Z][\w.&-]+(?:\s+[A-Z][\w.&-]+){0,3})/);
  return match?.[1] ?? null;
}
