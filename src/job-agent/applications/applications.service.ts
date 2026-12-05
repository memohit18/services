import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LlmService } from '../../common/ai/llm.service';
import { PrismaService } from '../../prisma/prisma.service';
import { DiscoveryPulseService } from '../discovery/discovery-pulse.service';
import { BACKGROUND_TASK_TYPES } from '../job-agent.constants';
import { BackgroundTasksService } from '../tasks/tasks.service';
import { ChannelResolveService } from './channel-resolve.service';
import { CreateApplicationDto } from './dto/create-application.dto';
import { MarkSubmittedDto } from './dto/mark-submitted.dto';

export const APPLICATION_STATUS = {
  draft: 'draft',
  preparing: 'preparing',
  prepared: 'prepared',
  awaitingApproval: 'awaiting_approval',
  approved: 'approved',
  submittedExternal: 'submitted_external',
  failed: 'failed',
  cancelled: 'cancelled',
} as const;

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly channelResolve: ChannelResolveService,
    private readonly tasks: BackgroundTasksService,
    private readonly llm: LlmService,
    private readonly discoveryPulse: DiscoveryPulseService,
  ) {}

  list(userId: string) {
    return this.prisma.jobApplication.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: {
        jobPosting: {
          select: {
            id: true,
            title: true,
            companyName: true,
            applyUrl: true,
            locationText: true,
            remoteClass: true,
            geoEligibility: true,
          },
        },
        events: {
          orderBy: { createdAt: 'desc' },
          take: 5,
        },
        artifacts: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });
  }

  async get(userId: string, id: string) {
    const application = await this.prisma.jobApplication.findFirst({
      where: { id, userId },
      include: {
        jobPosting: true,
        resume: true,
        events: { orderBy: { createdAt: 'asc' } },
        artifacts: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!application) {
      throw new NotFoundException('Application not found');
    }
    return application;
  }

  async create(userId: string, dto: CreateApplicationDto) {
    const posting = await this.prisma.jobPosting.findUnique({
      where: { id: dto.jobPostingId },
    });
    if (!posting) {
      throw new NotFoundException('Job posting not found');
    }

    const existing = await this.prisma.jobApplication.findUnique({
      where: {
        userId_jobPostingId: {
          userId,
          jobPostingId: dto.jobPostingId,
        },
      },
    });
    if (existing) {
      return this.get(userId, existing.id);
    }

    const resume = await this.resolveResume(userId, dto.resumeId);
    const channel = await this.channelResolve.resolve(
      posting.applyUrl ?? posting.sourceUrl,
    );

    const application = await this.prisma.jobApplication.create({
      data: {
        userId,
        jobPostingId: posting.id,
        status: APPLICATION_STATUS.draft,
        channelKind: channel.channelKind,
        channelCapabilities: channel.capabilities as Prisma.InputJsonValue,
        resolvedApplyUrl: channel.resolvedApplyUrl,
        destinationUrl: channel.resolvedApplyUrl,
        atsPlatform: channel.channelKind,
        channelResolvedAt: new Date(),
        resumeId: resume?.id ?? null,
      },
    });

    await this.addEvent(
      application.id,
      null,
      APPLICATION_STATUS.draft,
      'Application created with channel resolve',
      {
        channelKind: channel.channelKind,
        resolvedApplyUrl: channel.resolvedApplyUrl,
        notes: channel.notes,
      },
    );

    await this.prisma.applicationArtifact.create({
      data: {
        applicationId: application.id,
        kind: 'channel_report',
        title: `Channel: ${channel.channelKind}`,
        contentJson: channel as unknown as Prisma.InputJsonValue,
      },
    });

    if (resume) {
      await this.prisma.applicationArtifact.create({
        data: {
          applicationId: application.id,
          kind: 'resume_ref',
          title: resume.title,
          fileUrl: resume.fileUrl,
          fileKey: resume.fileKey,
          contentJson: {
            resumeId: resume.id,
            version: resume.version,
          } as Prisma.InputJsonValue,
        },
      });
    }

    return this.get(userId, application.id);
  }

  async enqueuePrepare(userId: string, id: string) {
    const application = await this.requireOwned(userId, id);
    if (
      application.status === APPLICATION_STATUS.submittedExternal ||
      application.status === APPLICATION_STATUS.cancelled
    ) {
      throw new BadRequestException(
        `Cannot prepare application in status ${application.status}`,
      );
    }

    await this.prisma.jobApplication.update({
      where: { id },
      data: { status: APPLICATION_STATUS.preparing },
    });
    await this.addEvent(
      id,
      application.status,
      APPLICATION_STATUS.preparing,
      'Prepare queued',
    );

    const task = await this.tasks.enqueueTask({
      userId,
      type: BACKGROUND_TASK_TYPES.prepare,
      payload: { applicationId: id, jobPostingId: application.jobPostingId },
      idempotencyKey: `prepare:${id}:${application.prepareRevision + 1}`,
    });

    return { applicationId: id, backgroundTaskId: task.id };
  }

  async prepareSync(userId: string, id: string) {
    const application = await this.requireOwned(userId, id);
    if (
      application.status === APPLICATION_STATUS.submittedExternal ||
      application.status === APPLICATION_STATUS.cancelled
    ) {
      throw new BadRequestException(
        `Cannot prepare application in status ${application.status}`,
      );
    }

    await this.prisma.jobApplication.update({
      where: { id },
      data: { status: APPLICATION_STATUS.preparing },
    });
    await this.addEvent(
      id,
      application.status,
      APPLICATION_STATUS.preparing,
      'Prepare started (sync)',
    );

    return this.runPrepare(id);
  }

  /**
   * Worker entry — prepares answers/cover letter/channel refresh.
   * Never auto-submits.
   */
  async runPrepare(applicationId: string) {
    let application = await this.prisma.jobApplication.findUnique({
      where: { id: applicationId },
      include: {
        jobPosting: true,
        resume: true,
      },
    });
    if (!application) {
      throw new NotFoundException('Application not found');
    }

    // Phase 5: prefer default resume when none attached yet.
    if (!application.resumeId) {
      const defaultResume = await this.prisma.resume.findFirst({
        where: { userId: application.userId, isDefault: true },
        orderBy: { createdAt: 'desc' },
      });
      if (defaultResume) {
        application = await this.prisma.jobApplication.update({
          where: { id: applicationId },
          data: { resumeId: defaultResume.id },
          include: { jobPosting: true, resume: true },
        });
      }
    }

    const [profile, preferences] = await Promise.all([
      this.prisma.careerProfile.findUnique({
        where: { userId: application.userId },
      }),
      this.prisma.careerPreference.findUnique({
        where: { userId: application.userId },
      }),
    ]);

    const channel = await this.channelResolve.resolve(
      application.jobPosting.applyUrl ?? application.jobPosting.sourceUrl,
    );

    const prepared = await this.buildPrepareCopy({
      jobTitle: application.jobPosting.title,
      companyName: application.jobPosting.companyName,
      description: application.jobPosting.descriptionText,
      currentRole: profile?.currentRole ?? null,
      city: profile?.city ?? null,
      country: profile?.country ?? null,
      summary: profile?.summary ?? null,
      preferredRoles: asStringArray(preferences?.preferredRoles),
      // Never include current employer in outbound application copy.
      redactEmployerName: profile?.currentCompany ?? null,
    });

    const nextRevision = application.prepareRevision + 1;

    await this.prisma.jobApplication.update({
      where: { id: applicationId },
      data: {
        status: APPLICATION_STATUS.prepared,
        prepareRevision: nextRevision,
        channelKind: channel.channelKind,
        channelCapabilities: channel.capabilities as Prisma.InputJsonValue,
        resolvedApplyUrl: channel.resolvedApplyUrl,
        destinationUrl: channel.resolvedApplyUrl,
        atsPlatform: channel.channelKind,
        channelResolvedAt: new Date(),
        answersJson: prepared.answers as Prisma.InputJsonValue,
        coverLetterText: prepared.coverLetter,
      },
    });

    await this.prisma.applicationArtifact.create({
      data: {
        applicationId,
        kind: 'channel_report',
        title: `Channel revise #${nextRevision}: ${channel.channelKind}`,
        contentJson: channel as unknown as Prisma.InputJsonValue,
      },
    });

    await this.prisma.applicationArtifact.create({
      data: {
        applicationId,
        kind: 'answers',
        title: `Application answers #${nextRevision}`,
        contentJson: prepared.answers as Prisma.InputJsonValue,
      },
    });

    await this.prisma.applicationArtifact.create({
      data: {
        applicationId,
        kind: 'cover_letter',
        title: `Cover letter #${nextRevision}`,
        contentText: prepared.coverLetter,
      },
    });

    await this.prisma.applicationArtifact.create({
      data: {
        applicationId,
        kind: 'resume_tailoring',
        title: `Resume tailoring notes #${nextRevision}`,
        contentText: prepared.resumeTailoringNotes,
      },
    });

    if (application.resume) {
      await this.prisma.applicationArtifact.create({
        data: {
          applicationId,
          kind: 'resume_ref',
          title: application.resume.title,
          fileUrl: application.resume.fileUrl,
          fileKey: application.resume.fileKey,
          contentJson: {
            resumeId: application.resume.id,
            version: application.resume.version,
            revision: nextRevision,
          } as Prisma.InputJsonValue,
        },
      });
    }

    await this.addEvent(
      applicationId,
      APPLICATION_STATUS.preparing,
      APPLICATION_STATUS.prepared,
      'Prepare completed (approval required before submit)',
      {
        prepareRevision: nextRevision,
        channelKind: channel.channelKind,
        requiresManual: channel.capabilities.requiresManual,
      },
    );

    return this.prisma.jobApplication.findUniqueOrThrow({
      where: { id: applicationId },
      include: {
        jobPosting: true,
        artifacts: { orderBy: { createdAt: 'desc' }, take: 10 },
        events: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
    });
  }

  async requestApproval(userId: string, id: string) {
    const application = await this.requireOwned(userId, id);
    if (
      application.status !== APPLICATION_STATUS.prepared &&
      application.status !== APPLICATION_STATUS.draft
    ) {
      throw new BadRequestException(
        'Application must be prepared (or draft) before requesting approval',
      );
    }
    if (!application.answersJson && !application.coverLetterText) {
      throw new BadRequestException(
        'Run prepare before requesting approval',
      );
    }

    const updated = await this.prisma.jobApplication.update({
      where: { id },
      data: {
        status: APPLICATION_STATUS.awaitingApproval,
        awaitingApprovalAt: new Date(),
      },
      include: { jobPosting: true },
    });

    await this.addEvent(
      id,
      application.status,
      APPLICATION_STATUS.awaitingApproval,
      'Awaiting user approval to submit externally',
    );

    return updated;
  }

  async approve(userId: string, id: string) {
    const application = await this.requireOwned(userId, id);
    if (application.status !== APPLICATION_STATUS.awaitingApproval) {
      throw new BadRequestException(
        'Application must be awaiting_approval before approve',
      );
    }

    const updated = await this.prisma.jobApplication.update({
      where: { id },
      data: {
        status: APPLICATION_STATUS.approved,
        approvedAt: new Date(),
      },
      include: { jobPosting: true },
    });

    await this.addEvent(
      id,
      application.status,
      APPLICATION_STATUS.approved,
      'User approved. External submit is manual/adapter-gated — not auto-submitted.',
      {
        destinationUrl: application.resolvedApplyUrl ?? application.destinationUrl,
        channelKind: application.channelKind,
      },
    );

    return {
      ...updated,
      submitDeferred: true,
      reason: 'manual_or_adapter_required',
    };
  }

  async markSubmitted(userId: string, id: string, dto: MarkSubmittedDto) {
    const application = await this.requireOwned(userId, id);
    if (
      application.status !== APPLICATION_STATUS.approved &&
      application.status !== APPLICATION_STATUS.awaitingApproval
    ) {
      throw new BadRequestException(
        'Mark submitted only after approval (or awaiting approval with explicit confirm)',
      );
    }

    const updated = await this.prisma.jobApplication.update({
      where: { id },
      data: {
        status: APPLICATION_STATUS.submittedExternal,
        submittedAt: new Date(),
        submitMode: 'manual_confirmed',
      },
      include: { jobPosting: true },
    });

    await this.addEvent(
      id,
      application.status,
      APPLICATION_STATUS.submittedExternal,
      dto.note?.trim() || 'User confirmed external submission',
      { submitMode: 'manual_confirmed' },
    );

    return updated;
  }

  private async buildPrepareCopy(input: {
    jobTitle: string;
    companyName: string;
    description?: string | null;
    currentRole?: string | null;
    city?: string | null;
    country?: string | null;
    summary?: string | null;
    preferredRoles?: string[];
    redactEmployerName?: string | null;
  }) {
    const location = [input.city, input.country].filter(Boolean).join(', ');
    const safeSummary = redactEmployer(
      input.summary?.slice(0, 600) ?? '',
      input.redactEmployerName,
    );

    const fallbackAnswers = {
      whyThisRole: `I am interested in the ${input.jobTitle} role at ${input.companyName} because it aligns with my experience as a ${input.currentRole || 'software engineer'} building production backend and full-stack systems.`,
      relevantExperience:
        safeSummary ||
        `Background in ${input.preferredRoles?.join(', ') || 'software engineering'} with focus on reliable APIs, data systems, and delivery.`,
      locationPreference: location
        ? `Based in ${location}; open to remote where eligible.`
        : 'Open to remote roles where eligible.',
      noticeAndAvailability:
        'Happy to share notice period and availability on request.',
    };

    const fallbackCover = [
      `Hello ${input.companyName} hiring team,`,
      '',
      fallbackAnswers.whyThisRole,
      '',
      fallbackAnswers.relevantExperience,
      '',
      fallbackAnswers.locationPreference,
      '',
      'Best regards',
    ].join('\n');

    const fallbackTailoring =
      'Emphasize production backend/full-stack delivery, remote collaboration, and role-specific skills from the JD. Keep current employer unnamed.';

    if (!this.llm.isConfigured()) {
      return {
        answers: fallbackAnswers,
        coverLetter: fallbackCover,
        resumeTailoringNotes: fallbackTailoring,
      };
    }

    this.discoveryPulse.beginAiWork('application_writer');
    try {
      const raw = await this.llm.generateJson<{
        answers?: Record<string, string>;
        coverLetter?: string;
        resumeTailoringNotes?: string;
      }>(
        [
          'Prepare job-application materials for a candidate.',
          'Return ONLY JSON with keys: answers (object of short string answers), coverLetter (string), resumeTailoringNotes (string).',
          'answers should include whyThisRole, relevantExperience, locationPreference, noticeAndAvailability.',
          'resumeTailoringNotes: 3-6 concrete bullets for how to tailor the existing resume to this JD (no inventing employers).',
          'Do not invent employers. CRITICAL: never mention the candidate current employer name.',
          'Keep cover letter under 160 words. No placeholders.',
          `jobTitle=${input.jobTitle}`,
          `companyName=${input.companyName}`,
          `currentRole=${input.currentRole ?? ''}`,
          `location=${location}`,
          `summary=${safeSummary}`,
          `preferredRoles=${(input.preferredRoles ?? []).join(', ')}`,
          input.redactEmployerName
            ? `doNotMentionEmployer=${input.redactEmployerName}`
            : '',
          `jdSnippet=${(input.description ?? '').slice(0, 1200)}`,
        ]
          .filter(Boolean)
          .join('\n'),
      );

      this.discoveryPulse.setAiProviderModel(
        this.llm.getLastUsedProvider(),
        this.llm.getLastUsedModel(),
      );

      const answers: Record<string, string> = {
        ...fallbackAnswers,
        ...(raw.answers ?? {}),
      };
      for (const key of Object.keys(answers)) {
        answers[key] = redactEmployer(
          String(answers[key] ?? ''),
          input.redactEmployerName,
        );
      }

      return {
        answers,
        coverLetter: redactEmployer(
          raw.coverLetter || fallbackCover,
          input.redactEmployerName,
        ),
        resumeTailoringNotes: redactEmployer(
          raw.resumeTailoringNotes || fallbackTailoring,
          input.redactEmployerName,
        ),
      };
    } catch {
      return {
        answers: fallbackAnswers,
        coverLetter: fallbackCover,
        resumeTailoringNotes: fallbackTailoring,
      };
    } finally {
      this.discoveryPulse.endAiWork({
        provider: this.llm.getLastUsedProvider(),
        model: this.llm.getLastUsedModel(),
      });
    }
  }

  private async resolveResume(userId: string, resumeId?: string) {
    if (resumeId) {
      const resume = await this.prisma.resume.findFirst({
        where: { id: resumeId, userId },
      });
      if (!resume) {
        throw new BadRequestException('Resume not found for user');
      }
      return resume;
    }
    return this.prisma.resume.findFirst({
      where: { userId, isDefault: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async requireOwned(userId: string, id: string) {
    const application = await this.prisma.jobApplication.findFirst({
      where: { id, userId },
    });
    if (!application) {
      throw new NotFoundException('Application not found');
    }
    return application;
  }

  private addEvent(
    applicationId: string,
    fromStatus: string | null,
    toStatus: string,
    note: string,
    dataJson?: Record<string, unknown>,
  ) {
    return this.prisma.applicationEvent.create({
      data: {
        applicationId,
        fromStatus,
        toStatus,
        note,
        dataJson: dataJson as Prisma.InputJsonValue | undefined,
      },
    });
  }
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function redactEmployer(text: string, employerName?: string | null) {
  if (!text) return '';
  if (!employerName?.trim()) return text;
  const escaped = employerName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text
    .replace(new RegExp(`\\bat\\s+${escaped}\\b`, 'gi'), '')
    .replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.])/g, '$1')
    .trim();
}
