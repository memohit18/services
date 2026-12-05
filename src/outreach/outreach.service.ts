import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LlmService } from '../common/ai/llm.service';
import { BACKGROUND_TASK_TYPES } from '../job-agent/job-agent.constants';
import { BackgroundTasksService } from '../job-agent/tasks/tasks.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateOutreachDraftDto } from './dto/create-outreach-draft.dto';
import { ScheduleFollowUpDto } from './dto/schedule-followup.dto';
import { ReviseOutreachDraftDto } from './dto/revise-outreach-draft.dto';
import { GmailService } from './gmail.service';

const STATUS = {
  draft: 'draft',
  awaitingApproval: 'awaiting_approval',
  approved: 'approved',
  sent: 'sent',
  failed: 'failed',
  cancelled: 'cancelled',
} as const;

const FOLLOWUP_STATUS = {
  pending: 'pending',
  awaitingApproval: 'awaiting_approval',
  sent: 'sent',
  cancelled: 'cancelled',
  completed: 'completed',
} as const;

@Injectable()
export class OutreachService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
    private readonly gmail: GmailService,
    @Inject(forwardRef(() => BackgroundTasksService))
    private readonly backgroundTasks: BackgroundTasksService,
  ) {}

  list(userId: string) {
    return this.prisma.outreachDraft.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: {
        contact: true,
        company: true,
        events: {
          orderBy: { createdAt: 'desc' },
          take: 5,
        },
      },
    });
  }

  async get(userId: string, id: string) {
    const draft = await this.prisma.outreachDraft.findFirst({
      where: { id, userId },
      include: {
        contact: true,
        company: true,
        events: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!draft) {
      throw new NotFoundException('Outreach draft not found');
    }
    return draft;
  }

  async create(userId: string, dto: CreateOutreachDraftDto) {
    const kind = dto.kind ?? 'job_specific';
    if (kind === 'job_specific' && !dto.jobPostingId) {
      throw new BadRequestException(
        'jobPostingId is required for job_specific outreach',
      );
    }

    let companyId = dto.companyId ?? null;
    let contactId = dto.contactId ?? null;
    let jobTitle = 'the role';
    let companyName = 'your company';
    let contactName = 'there';
    let contactEmail: string | null = null;

    if (dto.jobPostingId) {
      const match = await this.prisma.jobMatch.findUnique({
        where: {
          userId_jobPostingId: {
            userId,
            jobPostingId: dto.jobPostingId,
          },
        },
        include: { jobPosting: true },
      });
      if (!match) {
        throw new NotFoundException('Job not found for user');
      }
      jobTitle = match.jobPosting.title;
      companyName = match.jobPosting.companyName;
      companyId = companyId ?? match.jobPosting.companyId;
    }

    if (contactId) {
      const contact = await this.prisma.companyRecruitmentContact.findUnique({
        where: { id: contactId },
      });
      if (!contact) {
        throw new NotFoundException('Recruitment contact not found');
      }
      if (!contact.email) {
        throw new BadRequestException(
          'Contact has no email; cannot draft outreach',
        );
      }
      contactName = contact.name || contact.title || 'there';
      contactEmail = contact.email;
      companyId = companyId ?? contact.companyId;
    }

    if (companyId) {
      const company = await this.prisma.company.findUnique({
        where: { id: companyId },
      });
      if (company) companyName = company.name;
    }

    const [profile, user] = await Promise.all([
      this.prisma.careerProfile.findUnique({ where: { userId } }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { name: true, email: true },
      }),
    ]);

    const generated = await this.generateCopy({
      kind,
      jobTitle,
      companyName,
      contactName,
      senderName: user?.name?.trim() || null,
      senderEmail: user?.email?.trim() || null,
      currentRole: profile?.currentRole ?? null,
      // Used only to redact — never included in outbound outreach copy.
      redactEmployerName: profile?.currentCompany ?? null,
      phone: profile?.phone ?? null,
      city: profile?.city ?? null,
      country: profile?.country ?? null,
      timezone: profile?.timezone ?? null,
      profileSummary: profile?.summary ?? null,
      subjectOverride: dto.subject,
      bodyOverride: dto.body,
    });

    const cooldownKey = [
      kind,
      contactId ?? contactEmail ?? 'no-contact',
      dto.jobPostingId ?? 'proactive',
    ].join(':');

    try {
      const draft = await this.prisma.outreachDraft.create({
        data: {
          userId,
          companyId,
          contactId,
          jobPostingId: dto.jobPostingId ?? null,
          kind,
          subject: generated.subject,
          body: generated.body,
          status: STATUS.draft,
          cooldownKey,
        },
        include: { contact: true, company: true },
      });

      await this.addEvent(draft.id, null, STATUS.draft, 'Draft created');
      return draft;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'An outreach draft already exists for this contact/job cooldown key',
        );
      }
      throw error;
    }
  }

  async submitForApproval(userId: string, id: string) {
    const draft = await this.get(userId, id);
    if (draft.status !== STATUS.draft && draft.status !== STATUS.failed) {
      throw new BadRequestException(
        `Cannot submit draft in status ${draft.status}`,
      );
    }
    if (!draft.contactId) {
      throw new BadRequestException(
        'Attach a recruitment contact before requesting send approval',
      );
    }

    const updated = await this.prisma.outreachDraft.update({
      where: { id: draft.id },
      data: { status: STATUS.awaitingApproval },
      include: { contact: true, company: true },
    });
    await this.addEvent(
      draft.id,
      draft.status,
      STATUS.awaitingApproval,
      'Submitted for explicit user approval',
    );
    return updated;
  }

  /**
   * Explicit approval gate. Sends via connected Gmail (From = your mailbox).
   * Defers if Gmail is not connected / not configured.
   */
  async approveSend(userId: string, id: string) {
    const draft = await this.get(userId, id);
    if (draft.status !== STATUS.awaitingApproval) {
      throw new BadRequestException(
        'Draft must be awaiting_approval before approve-send',
      );
    }

    const toEmail = draft.contact?.email?.trim() || null;
    if (!toEmail) {
      throw new BadRequestException(
        'Recruitment contact email is required before sending',
      );
    }

    const gmailStatus = await this.gmail.getStatus(userId);
    if (!gmailStatus.configured || !gmailStatus.connected) {
      const updated = await this.prisma.outreachDraft.update({
        where: { id: draft.id },
        data: {
          status: STATUS.approved,
          approvedAt: new Date(),
        },
        include: { contact: true, company: true },
      });

      const reason = !gmailStatus.configured
        ? 'gmail_oauth_not_configured'
        : 'gmail_not_connected';
      await this.addEvent(
        draft.id,
        STATUS.awaitingApproval,
        STATUS.approved,
        'User approved send. Delivery deferred — connect Gmail to send as you.',
        { sendDeferred: true, reason },
      );

      return {
        ...updated,
        sendDeferred: true,
        sendDeferredReason: reason,
        gmailConfigured: gmailStatus.configured,
        gmailConnected: gmailStatus.connected,
      };
    }

    try {
      const sent = await this.gmail.sendEmail({
        userId,
        to: toEmail,
        subject: draft.subject,
        body: draft.body,
      });

      const updated = await this.prisma.outreachDraft.update({
        where: { id: draft.id },
        data: {
          status: STATUS.sent,
          approvedAt: new Date(),
          sentAt: new Date(),
          error: null,
        },
        include: { contact: true, company: true },
      });

      await this.addEvent(
        draft.id,
        STATUS.awaitingApproval,
        STATUS.sent,
        'User approved send and message was delivered from connected Gmail',
        {
          gmailMessageId: sent.messageId,
          from: sent.from,
          to: toEmail,
        },
      );

      return {
        ...updated,
        sendDeferred: false,
        gmailMessageId: sent.messageId,
        emailFrom: sent.from,
        gmailConfigured: true,
        gmailConnected: true,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Gmail send failed';
      await this.prisma.outreachDraft.update({
        where: { id: draft.id },
        data: {
          status: STATUS.failed,
          approvedAt: new Date(),
          error: message,
        },
      });
      await this.addEvent(
        draft.id,
        STATUS.awaitingApproval,
        STATUS.failed,
        'User approved send but Gmail delivery failed',
        { error: message },
      );
      throw new BadRequestException(message);
    }
  }

  async cancel(userId: string, id: string) {
    const draft = await this.get(userId, id);
    if (draft.status === STATUS.sent) {
      throw new BadRequestException('Cannot cancel a sent outreach');
    }
    const updated = await this.prisma.outreachDraft.update({
      where: { id: draft.id },
      data: {
        status: STATUS.cancelled,
        // Free the unique cooldown so the user can draft again.
        cooldownKey: null,
      },
      include: { contact: true, company: true },
    });
    await this.addEvent(draft.id, draft.status, STATUS.cancelled, 'Cancelled');
    return updated;
  }

  /**
   * Revise an existing draft from explicit user feedback.
   * Keeps the same draft row, regenerates subject/body with profile context.
   */
  async revise(userId: string, id: string, dto: ReviseOutreachDraftDto) {
    const draft = await this.get(userId, id);
    if (
      draft.status !== STATUS.draft &&
      draft.status !== STATUS.failed &&
      draft.status !== STATUS.awaitingApproval
    ) {
      throw new BadRequestException(
        `Cannot revise outreach in status ${draft.status}`,
      );
    }

    const feedback = dto.feedback.trim();
    if (!feedback) {
      throw new BadRequestException('Feedback is required');
    }

    let jobTitle = 'the role';
    let companyName = draft.company?.name || 'your company';
    let contactName = draft.contact?.name || draft.contact?.title || 'there';

    if (draft.jobPostingId) {
      const match = await this.prisma.jobMatch.findUnique({
        where: {
          userId_jobPostingId: {
            userId,
            jobPostingId: draft.jobPostingId,
          },
        },
        include: { jobPosting: true },
      });
      if (match) {
        jobTitle = match.jobPosting.title;
        companyName = match.jobPosting.companyName || companyName;
      }
    }

    const [profile, user] = await Promise.all([
      this.prisma.careerProfile.findUnique({ where: { userId } }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { name: true, email: true },
      }),
    ]);

    const generated = await this.generateCopy({
      kind: draft.kind,
      jobTitle,
      companyName,
      contactName,
      senderName: user?.name?.trim() || null,
      senderEmail: user?.email?.trim() || null,
      currentRole: profile?.currentRole ?? null,
      // Used only to redact — never included in outbound outreach copy.
      redactEmployerName: profile?.currentCompany ?? null,
      phone: profile?.phone ?? null,
      city: profile?.city ?? null,
      country: profile?.country ?? null,
      timezone: profile?.timezone ?? null,
      profileSummary: profile?.summary ?? null,
      subjectOverride: dto.subjectHint?.trim() || undefined,
      previousSubject: draft.subject,
      previousBody: draft.body,
      revisionFeedback: feedback,
    });

    const updated = await this.prisma.outreachDraft.update({
      where: { id: draft.id },
      data: {
        subject: generated.subject,
        body: generated.body,
        status: STATUS.draft,
        error: null,
      },
      include: { contact: true, company: true },
    });

    await this.addEvent(
      draft.id,
      draft.status,
      STATUS.draft,
      'Revised from user feedback',
      {
        feedback,
        previousSubject: draft.subject,
      },
    );

    return updated;
  }

  private async generateCopy(input: {
    kind: string;
    jobTitle: string;
    companyName: string;
    contactName: string;
    senderName?: string | null;
    senderEmail?: string | null;
    currentRole?: string | null;
    /** Current employer — never written into outreach; only used for redaction. */
    redactEmployerName?: string | null;
    phone?: string | null;
    city?: string | null;
    country?: string | null;
    timezone?: string | null;
    profileSummary?: string | null;
    subjectOverride?: string;
    bodyOverride?: string;
    previousSubject?: string | null;
    previousBody?: string | null;
    revisionFeedback?: string | null;
  }) {
    if (input.subjectOverride && input.bodyOverride && !input.revisionFeedback) {
      return {
        subject: input.subjectOverride,
        body: this.sanitizeOutreachBody(input.bodyOverride, input),
      };
    }

    const senderName = input.senderName || 'Candidate';
    const locationLine = [input.city, input.country].filter(Boolean).join(', ');
    // Best practice: do not disclose current employer when approaching other companies.
    const signature = [
      'Best regards,',
      senderName,
      input.currentRole || null,
      locationLine || null,
      input.phone || null,
      input.senderEmail || null,
    ]
      .filter(Boolean)
      .join('\n');

    const safeSummary = this.redactEmployer(
      input.profileSummary?.slice(0, 500) ?? '',
      input.redactEmployerName,
    );

    const fallbackSubject =
      input.kind === 'proactive'
        ? `Exploring opportunities at ${input.companyName}`
        : `Interest in ${input.jobTitle} at ${input.companyName}`;

    const fallbackBody = [
      `Hi ${input.contactName},`,
      '',
      input.kind === 'proactive'
        ? `I'm ${senderName}, a ${input.currentRole || 'software engineer'}, interested in opportunities on your team at ${input.companyName}.`
        : `I'm ${senderName}${
            input.currentRole ? `, a ${input.currentRole}` : ''
          }, writing regarding the ${input.jobTitle} role at ${input.companyName}.`,
      '',
      safeSummary || 'Happy to share more about my background if helpful.',
      '',
      signature,
    ]
      .filter((line) => line !== '')
      .join('\n');

    if (!this.llm.isConfigured()) {
      return {
        subject: input.subjectOverride || fallbackSubject,
        body: input.bodyOverride
          ? this.sanitizeOutreachBody(input.bodyOverride, input)
          : fallbackBody,
      };
    }

    try {
      const raw = await this.llm.generateJson<{
        subject?: string;
        body?: string;
      }>(
        [
          input.revisionFeedback
            ? 'Revise this job-seeker outreach email using the user feedback.'
            : 'Draft a concise professional job-seeker outreach email.',
          'Return ONLY JSON with keys subject and body.',
          'Do not invent facts. Keep under 180 words.',
          'Sign the email using ONLY the provided sender identity fields.',
          'Never use placeholders like [Your Name], [Your Title], or [Your Company].',
          'CRITICAL: Do NOT mention the candidate current employer/company name anywhere.',
          'Do not invent a current company. Describe experience by role/skills only.',
          `kind=${input.kind}`,
          `jobTitle=${input.jobTitle}`,
          `targetCompanyName=${input.companyName}`,
          `contactName=${input.contactName}`,
          `senderName=${senderName}`,
          `senderEmail=${input.senderEmail ?? ''}`,
          `currentRole=${input.currentRole ?? ''}`,
          `phone=${input.phone ?? ''}`,
          `city=${input.city ?? ''}`,
          `country=${input.country ?? ''}`,
          `timezone=${input.timezone ?? ''}`,
          `summary=${safeSummary}`,
          `requiredSignature=${JSON.stringify(signature)}`,
          input.redactEmployerName
            ? `doNotMentionEmployer=${input.redactEmployerName}`
            : '',
          input.previousSubject
            ? `previousSubject=${input.previousSubject}`
            : '',
          input.previousBody
            ? `previousBody=${this.redactEmployer(input.previousBody, input.redactEmployerName)}`
            : '',
          input.revisionFeedback
            ? `userFeedback=${input.revisionFeedback}`
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );

      const body = this.sanitizeOutreachBody(
        input.bodyOverride || raw.body || fallbackBody,
        input,
      );

      return {
        subject: input.subjectOverride || raw.subject || fallbackSubject,
        body: this.ensureSignature(body, signature),
      };
    } catch {
      return {
        subject: input.subjectOverride || fallbackSubject,
        body: input.bodyOverride
          ? this.sanitizeOutreachBody(input.bodyOverride, input)
          : fallbackBody,
      };
    }
  }

  private sanitizeOutreachBody(
    body: string,
    input: {
      senderName?: string | null;
      senderEmail?: string | null;
      currentRole?: string | null;
      redactEmployerName?: string | null;
      phone?: string | null;
      city?: string | null;
      country?: string | null;
    },
  ) {
    const location = [input.city, input.country].filter(Boolean).join(', ');
    const withPlaceholders = body
      .replace(/\[Your Name\]/gi, input.senderName || 'Candidate')
      .replace(/\[Your Title\]/gi, input.currentRole || '')
      .replace(/\[Your Company\]/gi, '')
      .replace(/\[Your Email\]/gi, input.senderEmail || '')
      .replace(/\[Your Phone\]/gi, input.phone || '')
      .replace(/\[Your Location\]/gi, location);

    return this.redactEmployer(withPlaceholders, input.redactEmployerName)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  private redactEmployer(text: string, employerName?: string | null) {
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

  private ensureSignature(body: string, signature: string) {
    const trimmed = body.trim();
    if (!trimmed) return signature;
    const firstSigLine = signature.split('\n')[0]?.toLowerCase() ?? '';
    if (
      firstSigLine &&
      trimmed.toLowerCase().includes(firstSigLine.replace(',', ''))
    ) {
      return trimmed;
    }
    return `${trimmed}\n\n${signature}`;
  }

  /** Phase 4: schedule a follow-up reminder for a sent draft. */
  async scheduleFollowUp(
    userId: string,
    draftId: string,
    dto: ScheduleFollowUpDto,
  ) {
    const draft = await this.get(userId, draftId);
    if (draft.status !== STATUS.sent && draft.status !== STATUS.approved) {
      throw new BadRequestException(
        'Follow-ups can only be scheduled after outreach is sent or approved',
      );
    }
    const dueAt = new Date(dto.dueAt);
    if (Number.isNaN(dueAt.getTime()) || dueAt.getTime() <= Date.now()) {
      throw new BadRequestException('dueAt must be in the future');
    }

    const existing = await this.prisma.outreachFollowUp.findFirst({
      where: {
        userId,
        draftId,
        status: {
          in: [
            FOLLOWUP_STATUS.pending,
            FOLLOWUP_STATUS.awaitingApproval,
          ],
        },
      },
    });
    if (existing) {
      throw new ConflictException(
        'An open follow-up already exists for this draft',
      );
    }

    const followUp = await this.prisma.outreachFollowUp.create({
      data: {
        userId,
        draftId,
        status: FOLLOWUP_STATUS.pending,
        dueAt,
        note: dto.note?.trim() || null,
      },
    });

    const task = await this.backgroundTasks.enqueueTask({
      userId,
      type: BACKGROUND_TASK_TYPES.followup,
      payload: { followUpId: followUp.id, draftId },
      startAfter: dueAt,
      idempotencyKey: `ja.followup:${followUp.id}`,
    });

    return this.prisma.outreachFollowUp.update({
      where: { id: followUp.id },
      data: { backgroundTaskId: task.id },
    });
  }

  listFollowUps(userId: string) {
    return this.prisma.outreachFollowUp.findMany({
      where: { userId },
      orderBy: { dueAt: 'asc' },
      take: 50,
      include: {
        draft: {
          select: {
            id: true,
            subject: true,
            status: true,
            companyId: true,
            contactId: true,
          },
        },
      },
    });
  }

  async requestFollowUpApproval(userId: string, followUpId: string) {
    const followUp = await this.requireFollowUp(userId, followUpId);
    if (
      followUp.status !== FOLLOWUP_STATUS.pending &&
      followUp.status !== FOLLOWUP_STATUS.awaitingApproval
    ) {
      throw new BadRequestException(
        `Cannot request approval in status ${followUp.status}`,
      );
    }
    return this.prisma.outreachFollowUp.update({
      where: { id: followUp.id },
      data: { status: FOLLOWUP_STATUS.awaitingApproval },
    });
  }

  async approveFollowUpSend(userId: string, followUpId: string) {
    const followUp = await this.requireFollowUp(userId, followUpId);
    if (followUp.status !== FOLLOWUP_STATUS.awaitingApproval) {
      throw new BadRequestException(
        'Follow-up must be awaiting approval before send',
      );
    }

    const draft = await this.get(userId, followUp.draftId);
    const toEmail = draft.contact?.email;
    if (!toEmail) {
      throw new BadRequestException('Draft contact email is missing');
    }

    const gmailStatus = await this.gmail.getStatus(userId);
    if (!gmailStatus.connected) {
      throw new BadRequestException('Connect Gmail before sending follow-ups');
    }

    const subject = `Re: ${draft.subject}`;
    const body =
      followUp.note?.trim() ||
      `Hi,\n\nJust following up on my earlier note in case it was buried.\n\nHappy to share more detail whenever useful.\n`;

    const sent = await this.gmail.sendEmail({
      userId,
      to: toEmail,
      subject,
      body,
    });

    const updated = await this.prisma.outreachFollowUp.update({
      where: { id: followUp.id },
      data: {
        status: FOLLOWUP_STATUS.sent,
        approvedAt: new Date(),
        sentAt: new Date(),
      },
    });

    await this.addEvent(
      draft.id,
      draft.status,
      draft.status,
      'Follow-up email sent after explicit approval',
      { followUpId: followUp.id, gmailMessageId: sent.messageId },
    );

    return { ...updated, gmailMessageId: sent.messageId, emailFrom: sent.from };
  }

  async cancelFollowUp(userId: string, followUpId: string) {
    const followUp = await this.requireFollowUp(userId, followUpId);
    if (
      followUp.status === FOLLOWUP_STATUS.sent ||
      followUp.status === FOLLOWUP_STATUS.completed
    ) {
      throw new BadRequestException('Cannot cancel a completed follow-up');
    }
    return this.prisma.outreachFollowUp.update({
      where: { id: followUp.id },
      data: {
        status: FOLLOWUP_STATUS.cancelled,
        cancelledAt: new Date(),
      },
    });
  }

  /** Worker: due follow-up becomes awaiting_approval (never auto-sends). */
  async markFollowUpDue(followUpId: string) {
    const followUp = await this.prisma.outreachFollowUp.findUnique({
      where: { id: followUpId },
    });
    if (!followUp) {
      throw new NotFoundException('Follow-up not found');
    }
    if (followUp.status !== FOLLOWUP_STATUS.pending) {
      return followUp;
    }
    return this.prisma.outreachFollowUp.update({
      where: { id: followUp.id },
      data: { status: FOLLOWUP_STATUS.awaitingApproval },
    });
  }

  private async requireFollowUp(userId: string, id: string) {
    const followUp = await this.prisma.outreachFollowUp.findFirst({
      where: { id, userId },
    });
    if (!followUp) {
      throw new NotFoundException('Follow-up not found');
    }
    return followUp;
  }

  private addEvent(
    draftId: string,
    fromStatus: string | null,
    toStatus: string,
    note: string,
    dataJson?: Record<string, unknown>,
  ) {
    return this.prisma.outreachEvent.create({
      data: {
        draftId,
        fromStatus,
        toStatus,
        note,
        dataJson: dataJson as Prisma.InputJsonValue | undefined,
      },
    });
  }
}
