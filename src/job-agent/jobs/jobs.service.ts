import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { htmlToPlainText } from '../../common/utils/html-to-plain-text';
import { PrismaService } from '../../prisma/prisma.service';
import { APPLICATION_STATUS } from '../applications/applications.service';
import { isDigestAggregateTitle } from '../connectors/gmail-alerts.digest';
import {
  isCtaOrChromeText,
  isGarbageJobTitle,
} from '../connectors/gmail-alerts.quality';
import {
  applySkipFeedback,
  parseFeedbackSignals,
  type ExploreFeedbackReason,
} from '../matching/feedback-signals.util';
import { MatchingService } from '../matching/matching.service';
import {
  classifyForUser,
  loadUserEligibilityContext,
} from '../pipelines/eligibility-context';
import { buildJobFingerprint } from '../pipelines/fingerprint.util';
import { PipelineService } from '../pipelines/pipeline.service';
import type { ExploreFeedbackDto } from './dto/explore-feedback.dto';
import type { ExploreChannel } from './dto/record-explore.dto';
import { ExtensionIngestDto } from './dto/extension-ingest.dto';
import { ImportJobDto } from './dto/import-job.dto';
import { jobFeedFeedbackWhere } from './job-feed-filter.util';
import { platformSupports } from '../connectors/platform-capabilities';

const MANUAL_SOURCE_KEY = 'manual';

const GOOD_MATCH_RECS = new Set(['strong_apply', 'apply']);
const FAST_REMATCH_LIMIT = 25;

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
      // Keep applied visible so back/forth navigation still shows status.
      // Dismissed (skipped with feedback) stays out of the feed.
      ...jobFeedFeedbackWhere(),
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

    const withApps = await this.attachApplications(userId, matches);

    // Hide digest wrappers, CTA chrome, seniority-only, and opaque titles.
    const cleaned = withApps.filter((match) => {
      const title = match.jobPosting.title;
      const company = match.jobPosting.companyName;
      if (isDigestAggregateTitle(title)) return false;
      if (isDigestAggregateTitle(company)) return false;
      if (/\band\s+\d+\s+more\s+jobs?\b/i.test(company)) return false;
      if (isGarbageJobTitle(title) || isCtaOrChromeText(title)) return false;
      if (isCtaOrChromeText(company)) return false;
      if (/^(senior|junior|staff|principal|lead)$/i.test(title.trim())) {
        return false;
      }
      return true;
    });

    // Collapse near-duplicates (same apply URL or same title+company).
    const deduped = dedupeMatchesForFeed(cleaned);
    const items = deduped.map((match) => withPlainDescription(match));

    return {
      items,
      total: Math.max(0, total - (withApps.length - items.length)),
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

    const [enriched] = await this.attachApplications(userId, [match]);
    return withPlainDescription(enriched ?? match);
  }

  async importManual(userId: string, dto: ImportJobDto) {
    return this.importListing(userId, MANUAL_SOURCE_KEY, dto);
  }

  /** Chrome extension supervised ingest (Phase 2). */
  async importFromExtension(userId: string, dto: ExtensionIngestDto) {
    if (!platformSupports(dto.platformKey, 'extension_ingest')) {
      throw new BadRequestException(
        `Platform ${dto.platformKey} does not support extension ingest`,
      );
    }
    return this.importListing(userId, dto.platformKey, dto);
  }

  private async importListing(
    userId: string,
    sourceKey: string,
    dto: ImportJobDto | ExtensionIngestDto,
  ) {
    const definition = await this.prisma.jobSourceDefinition.findUnique({
      where: { key: sourceKey },
    });
    if (!definition || !definition.isActive) {
      throw new NotFoundException(`Source definition missing: ${sourceKey}`);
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
   * Record that the user opened Source / View role / Open listing.
   * Good matches enter pending feedback so we can ask on return.
   */
  async recordExplore(
    userId: string,
    jobPostingId: string,
    channel: ExploreChannel,
  ) {
    await this.ensureUserCanAccess(userId, jobPostingId);

    const existing = await this.prisma.jobMatch.findUnique({
      where: { userId_jobPostingId: { userId, jobPostingId } },
      select: {
        id: true,
        recommendation: true,
        feedbackStatus: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('Job not found for user');
    }

    // Already resolved — still refresh explore stamp, do not reopen feedback.
    if (
      existing.feedbackStatus === 'applied' ||
      existing.feedbackStatus === 'dismissed'
    ) {
      return this.prisma.jobMatch.update({
        where: { id: existing.id },
        data: {
          exploredAt: new Date(),
          exploreChannel: channel,
        },
        include: {
          jobPosting: {
            select: {
              id: true,
              title: true,
              companyName: true,
              locationText: true,
              salaryMin: true,
              salaryMax: true,
              salaryCurrency: true,
              applyUrl: true,
              sourceUrl: true,
            },
          },
        },
      });
    }

    const shouldAsk =
      existing.feedbackStatus === 'pending' ||
      GOOD_MATCH_RECS.has(existing.recommendation ?? '');

    return this.prisma.jobMatch.update({
      where: { id: existing.id },
      data: {
        exploredAt: new Date(),
        exploreChannel: channel,
        ...(shouldAsk
          ? {
              feedbackStatus: 'pending',
            }
          : {}),
      },
      include: {
        jobPosting: {
          select: {
            id: true,
            title: true,
            companyName: true,
            locationText: true,
            salaryMin: true,
            salaryMax: true,
            salaryCurrency: true,
            applyUrl: true,
            sourceUrl: true,
          },
        },
      },
    });
  }

  async listPendingExploreFeedback(userId: string) {
    const matches = await this.prisma.jobMatch.findMany({
      where: {
        userId,
        feedbackStatus: 'pending',
        exploredAt: { not: null },
      },
      orderBy: { exploredAt: 'desc' },
      take: 10,
      include: {
        jobPosting: {
          select: {
            id: true,
            title: true,
            companyName: true,
            locationText: true,
            salaryMin: true,
            salaryMax: true,
            salaryCurrency: true,
            applyUrl: true,
            sourceUrl: true,
          },
        },
      },
    });

    return matches;
  }

  /**
   * Capture apply / skip after explore. Skip applies preference signals and
   * re-scores the existing feed deterministically (no discovery + no LLM).
   */
  async submitExploreFeedback(
    userId: string,
    jobPostingId: string,
    dto: ExploreFeedbackDto,
  ) {
    await this.ensureUserCanAccess(userId, jobPostingId);

    const match = await this.prisma.jobMatch.findUnique({
      where: { userId_jobPostingId: { userId, jobPostingId } },
      include: {
        jobPosting: true,
      },
    });
    if (!match) {
      throw new NotFoundException('Job not found for user');
    }

    if (dto.outcome === 'applied') {
      const now = new Date();
      await this.prisma.jobApplication.upsert({
        where: {
          userId_jobPostingId: { userId, jobPostingId },
        },
        create: {
          userId,
          jobPostingId,
          status: APPLICATION_STATUS.submittedExternal,
          submitMode: 'manual_confirmed',
          submittedAt: now,
          destinationUrl:
            match.jobPosting.applyUrl ?? match.jobPosting.sourceUrl ?? undefined,
        },
        update: {
          status: APPLICATION_STATUS.submittedExternal,
          submitMode: 'manual_confirmed',
          submittedAt: now,
        },
      });

      const updated = await this.prisma.jobMatch.update({
        where: { id: match.id },
        data: {
          feedbackStatus: 'applied',
          feedbackReason: null,
          feedbackMessage: dto.note?.trim() || null,
          feedbackAt: now,
          recommendation: match.recommendation ?? 'apply',
        },
        include: {
          jobPosting: {
            include: {
              sources: {
                include: {
                  sourceDefinition: { select: { key: true, name: true } },
                },
              },
            },
          },
        },
      });

      const [enriched] = await this.attachApplications(userId, [updated]);

      return {
        match: withPlainDescription(enriched ?? updated),
        rematchedCount: 0,
        preferencesUpdated: false,
      };
    }

    const reason = dto.reason;
    if (!reason) {
      throw new BadRequestException('reason is required when skipping');
    }
    if (reason === 'custom' && !dto.message?.trim() && !dto.note?.trim()) {
      throw new BadRequestException('message is required for custom skip');
    }

    const message = (dto.message ?? dto.note)?.trim() || undefined;
    const preferences = await this.prisma.careerPreference.findUnique({
      where: { userId },
    });

    const signals = applySkipFeedback({
      existing: preferences?.feedbackSignals,
      reason: reason as ExploreFeedbackReason,
      message,
      jobPostingId,
      companyName: match.jobPosting.companyName,
      locationText: match.jobPosting.locationText,
      salaryMax: match.jobPosting.salaryMax,
      salaryMin: match.jobPosting.salaryMin,
    });

    let preferencesUpdated = false;
    if (preferences) {
      const nextMinSalary =
        signals.minSalaryFloor != null
          ? Math.max(preferences.minSalary ?? 0, signals.minSalaryFloor)
          : preferences.minSalary;

      const preferRemote =
        reason === 'location' ? true : preferences.remoteOnly;

      await this.prisma.careerPreference.update({
        where: { userId },
        data: {
          feedbackSignals: signals as unknown as Prisma.InputJsonValue,
          minSalary: nextMinSalary,
          remoteOnly: preferRemote,
        },
      });
      preferencesUpdated = true;
    } else {
      // Still learn signals if prefs row is missing — create a minimal shell.
      await this.prisma.careerPreference.create({
        data: {
          userId,
          preferredRoles: [],
          preferredLocations: [],
          employmentTypes: ['full_time'],
          workModes: ['remote'],
          preferredSkills: [],
          feedbackSignals: signals as unknown as Prisma.InputJsonValue,
          minSalary: signals.minSalaryFloor,
          remoteOnly: reason === 'location' ? true : true,
        },
      });
      preferencesUpdated = true;
    }

    const dismissed = await this.prisma.jobMatch.update({
      where: { id: match.id },
      data: {
        feedbackStatus: 'dismissed',
        feedbackReason: reason,
        feedbackMessage: message ?? null,
        feedbackAt: new Date(),
        recommendation: 'skip',
        scoreTotal: 0,
        rationale: `Skipped after explore: ${reason}${
          message ? ` — ${message}` : ''
        }`,
        scoresJson: {
          ...(typeof match.scoresJson === 'object' && match.scoresJson
            ? (match.scoresJson as object)
            : {}),
          exploreDismissed: true,
          feedbackReason: reason,
        } as Prisma.InputJsonValue,
      },
      include: {
        jobPosting: {
          include: {
            sources: {
              include: {
                sourceDefinition: { select: { key: true, name: true } },
              },
            },
          },
        },
      },
    });

    const rematchedCount = await this.rematchFeedFast(userId, {
      excludeJobPostingId: jobPostingId,
      limit: FAST_REMATCH_LIMIT,
    });

    return {
      match: withPlainDescription(dismissed),
      rematchedCount,
      preferencesUpdated,
      feedbackSignals: parseFeedbackSignals(signals),
    };
  }

  /**
   * Deterministic-only re-score of the current eligible feed.
   * Intentionally skips LLM and discovery so explore feedback feels instant.
   */
  async rematchFeedFast(
    userId: string,
    options?: { excludeJobPostingId?: string; limit?: number },
  ) {
    const limit = options?.limit ?? FAST_REMATCH_LIMIT;
    const matches = await this.prisma.jobMatch.findMany({
      where: {
        userId,
        OR: [{ feedbackStatus: null }, { feedbackStatus: 'pending' }],
        ...(options?.excludeJobPostingId
          ? { jobPostingId: { not: options.excludeJobPostingId } }
          : {}),
        jobPosting: {
          status: { notIn: ['rejected', 'archived'] },
          geoEligibility: 'eligible',
        },
      },
      orderBy: [{ scoreTotal: 'desc' }, { updatedAt: 'desc' }],
      take: limit,
      select: { jobPostingId: true },
    });

    let rematched = 0;
    for (const item of matches) {
      await this.matching.matchForUser(userId, item.jobPostingId, {
        useLlm: false,
      });
      rematched += 1;
    }
    return rematched;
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

  private async attachApplications<
    T extends { jobPostingId: string; feedbackStatus?: string | null },
  >(userId: string, matches: T[]) {
    if (!matches.length) return matches.map((match) => ({ ...match, application: null }));

    const apps = await this.prisma.jobApplication.findMany({
      where: {
        userId,
        jobPostingId: { in: matches.map((match) => match.jobPostingId) },
      },
      select: {
        id: true,
        jobPostingId: true,
        status: true,
        submittedAt: true,
        updatedAt: true,
      },
    });
    const byPosting = new Map(apps.map((app) => [app.jobPostingId, app]));

    return matches.map((match) => {
      const application = byPosting.get(match.jobPostingId) ?? null;
      const applied =
        match.feedbackStatus === 'applied' ||
        application?.status === APPLICATION_STATUS.submittedExternal;
      return {
        ...match,
        application,
        applied,
      };
    });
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

function normalizeDedupePart(value: string | null | undefined) {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function hostPathKey(url: string | null | undefined) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`.toLowerCase();
  } catch {
    return '';
  }
}

function matchDedupeKey(match: {
  jobPosting: {
    title: string;
    companyName: string;
    applyUrl?: string | null;
    sourceUrl?: string | null;
  };
}) {
  const urlKey = hostPathKey(
    match.jobPosting.applyUrl ?? match.jobPosting.sourceUrl,
  );
  if (urlKey) return `url:${urlKey}`;
  return `tc:${normalizeDedupePart(match.jobPosting.title)}|${normalizeDedupePart(
    match.jobPosting.companyName,
  )}`;
}

function dedupeMatchesForFeed<
  T extends {
    scoreTotal?: number | null;
    updatedAt?: Date | string;
    applied?: boolean;
    jobPosting: {
      title: string;
      companyName: string;
      applyUrl?: string | null;
      sourceUrl?: string | null;
    };
  },
>(matches: T[]): T[] {
  const best = new Map<string, T>();
  for (const match of matches) {
    const key = matchDedupeKey(match);
    const existing = best.get(key);
    if (!existing) {
      best.set(key, match);
      continue;
    }
    const existingScore = existing.scoreTotal ?? -1;
    const nextScore = match.scoreTotal ?? -1;
    const preferNext =
      (match.applied && !existing.applied) ||
      nextScore > existingScore ||
      (nextScore === existingScore &&
        new Date(match.updatedAt ?? 0).getTime() >
          new Date(existing.updatedAt ?? 0).getTime());
    if (preferNext) best.set(key, match);
  }
  return [...best.values()].sort(
    (a, b) => (b.scoreTotal ?? 0) - (a.scoreTotal ?? 0),
  );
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
