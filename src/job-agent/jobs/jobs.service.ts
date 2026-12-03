import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { htmlToPlainText } from '../../common/utils/html-to-plain-text';
import { PrismaService } from '../../prisma/prisma.service';
import { isDigestAggregateTitle } from '../connectors/gmail-alerts.digest';
import {
  isCtaOrChromeText,
  isGarbageJobTitle,
} from '../connectors/gmail-alerts.quality';
import { MatchingService } from '../matching/matching.service';
import {
  classifyForUser,
  loadUserEligibilityContext,
} from '../pipelines/eligibility-context';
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
    const limit = query.limit ?? 100;

    const where: Prisma.JobMatchWhereInput = {
      userId,
      jobPosting: query.status
        ? { status: query.status }
        : {
            // Default feed: only roles that passed work-location / visa checks.
            // needs_review + ineligible stay out until Rematch / re-sync upgrades them.
            status: { notIn: ['rejected', 'archived'] },
            geoEligibility: 'eligible',
          },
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

    // Hide digest wrappers, CTA chrome, seniority-only, and opaque titles.
    const items = matches
      .filter((match) => {
        const title = match.jobPosting.title;
        const company = match.jobPosting.companyName;
        if (isDigestAggregateTitle(title)) return false;
        if (isGarbageJobTitle(title) || isCtaOrChromeText(title)) return false;
        if (isCtaOrChromeText(company)) return false;
        if (/^(senior|junior|staff|principal|lead)$/i.test(title.trim())) {
          return false;
        }
        return true;
      })
      .map((match) => withPlainDescription(match));

    return {
      items,
      total: Math.max(0, total - (matches.length - items.length)),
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

    const eligibilityCtx = await loadUserEligibilityContext(this.prisma, userId);
    const eligibility = classifyForUser(
      {
        locationText: dto.locationText,
        descriptionText,
      },
      eligibilityCtx,
    );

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

  /**
   * Wipe job-agent feed data for a fresh resync accuracy check.
   * Keeps career profile/preferences/resume and source connections.
   */
  async clearFeedForUser(userId: string) {
    const connections = await this.prisma.userJobSourceConnection.findMany({
      where: { userId },
      select: { id: true },
    });
    const connectionIds = connections.map((item) => item.id);

    const [matches, applications, syncRuns, rawListings] = await this.prisma.$transaction([
      this.prisma.jobMatch.deleteMany({ where: { userId } }),
      this.prisma.jobApplication.deleteMany({ where: { userId } }),
      this.prisma.jobSourceSyncRun.deleteMany({
        where: { connectionId: { in: connectionIds } },
      }),
      this.prisma.jobRawListing.deleteMany({
        where: { connectionId: { in: connectionIds } },
      }),
    ]);

    if (connectionIds.length) {
      await this.prisma.userJobSourceConnection.updateMany({
        where: { id: { in: connectionIds } },
        data: {
          discoveredCount: 0,
          lastSuccessAt: null,
          lastError: null,
          lastErrorAt: null,
          healthStatus: 'idle',
        },
      });
    }

    return {
      deletedMatches: matches.count,
      deletedApplications: applications.count,
      deletedSyncRuns: syncRuns.count,
      deletedRawListings: rawListings.count,
      resetConnections: connectionIds.length,
    };
  }

  async discoveryInsights(userId: string) {
    const [skills, matches] = await Promise.all([
      this.prisma.careerSkill.findMany({
        where: { userId },
        select: { name: true },
      }),
      this.prisma.jobMatch.findMany({
        where: {
          userId,
          jobPosting: {
            status: { notIn: ['rejected', 'archived'] },
            geoEligibility: 'eligible',
          },
        },
        take: 300,
        orderBy: [{ scoreTotal: 'desc' }, { updatedAt: 'desc' }],
        include: {
          jobPosting: {
            select: {
              title: true,
              descriptionText: true,
              remoteClass: true,
              companyName: true,
            },
          },
        },
      }),
    ]);

    const userSkills = new Set(
      skills.map((skill) => skill.name.trim().toLowerCase()).filter(Boolean),
    );

    const roleCounts = new Map<string, number>();
    const skillCounts = new Map<string, number>();

    for (const match of matches) {
      const role = normalizeRoleLabel(match.jobPosting.title);
      if (role) roleCounts.set(role, (roleCounts.get(role) ?? 0) + 1);

      const scores = match.scoresJson as
        | { skillHits?: unknown }
        | null
        | undefined;
      const hits = Array.isArray(scores?.skillHits)
        ? scores.skillHits.filter((item): item is string => typeof item === 'string')
        : [];

      for (const hit of hits) {
        const key = hit.trim();
        if (!key) continue;
        skillCounts.set(key, (skillCounts.get(key) ?? 0) + 1);
      }

      for (const token of extractSkillishTokens(
        `${match.jobPosting.title} ${htmlToPlainText(match.jobPosting.descriptionText).slice(0, 1200)}`,
      )) {
        skillCounts.set(token, (skillCounts.get(token) ?? 0) + 1);
      }
    }

    const trendingRoles = [...roleCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([label, count]) => ({ label, count }));

    const trendingSkills = [...skillCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 16)
      .map(([label, count]) => ({
        label,
        count,
        onProfile: userSkills.has(label.toLowerCase()),
      }));

    const skillGaps = trendingSkills
      .filter((item) => !item.onProfile)
      .slice(0, 8);

    return {
      eligibleMatchCount: matches.length,
      trendingRoles,
      trendingSkills,
      skillGaps,
      guidance:
        skillGaps.length > 0
          ? 'Learn or add these trending skills on your resume, then Rematch / re-sync for a tighter feed.'
          : matches.length === 0
            ? 'Sync a discovery source to unlock trending roles and skill gaps.'
            : 'Your profile already covers the top skills in this eligible feed.',
    };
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

function normalizeRoleLabel(title: string): string | null {
  const cleaned = title
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  const parts = cleaned.split(/[|\-–—]/);
  const head = (parts[0] || cleaned).trim();
  return head.slice(0, 80) || null;
}

const TRENDING_SKILL_LEXICON = [
  'typescript',
  'javascript',
  'python',
  'java',
  'go',
  'golang',
  'rust',
  'kotlin',
  'react',
  'next.js',
  'nextjs',
  'node.js',
  'nodejs',
  'nestjs',
  'express',
  'graphql',
  'postgresql',
  'postgres',
  'mysql',
  'mongodb',
  'redis',
  'kafka',
  'aws',
  'gcp',
  'azure',
  'docker',
  'kubernetes',
  'k8s',
  'terraform',
  'ci/cd',
  'system design',
  'microservices',
  'llm',
  'machine learning',
  'ml',
  'ai',
  'langchain',
  'fastapi',
  'django',
  'spring',
  'kafka',
  'spark',
  'airflow',
];

function extractSkillishTokens(text: string): string[] {
  const haystack = text.toLowerCase();
  const found: string[] = [];
  for (const skill of TRENDING_SKILL_LEXICON) {
    const pattern = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    if (new RegExp(`(?:^|[^a-z0-9])${pattern}(?:[^a-z0-9]|$)`, 'i').test(haystack)) {
      found.push(skill === 'nodejs' ? 'Node.js' : skill === 'nextjs' ? 'Next.js' : skill === 'golang' ? 'Go' : skill === 'k8s' ? 'Kubernetes' : skill === 'postgres' ? 'PostgreSQL' : skill.replace(/\b\w/g, (c) => c.toUpperCase()));
    }
  }
  return found;
}
