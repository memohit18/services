import { Injectable, Logger } from '@nestjs/common';
import { CompanyIntelService } from '../company-intel/company-intel.service';
import { ApplicationsService } from '../job-agent/applications/applications.service';
import { JobsService } from '../job-agent/jobs/jobs.service';
import { SourcesService } from '../job-agent/sources/sources.service';
import { OutreachService } from '../outreach/outreach.service';
import { PrismaService } from '../prisma/prisma.service';

export type AgentToolContext = {
  userId: string;
  executionId: string;
  instruction: string;
  shared: Record<string, unknown>;
};

@Injectable()
export class AgentToolsService {
  private readonly logger = new Logger(AgentToolsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sources: SourcesService,
    private readonly jobs: JobsService,
    private readonly companyIntel: CompanyIntelService,
    private readonly outreach: OutreachService,
    private readonly applications: ApplicationsService,
  ) {}

  async runAgentTool(
    agentKey: string,
    ctx: AgentToolContext,
  ): Promise<Record<string, unknown>> {
    switch (agentKey) {
      case 'career':
        return this.career(ctx);
      case 'discovery':
        return this.discovery(ctx);
      case 'matching':
        return this.matching(ctx);
      case 'company_research':
        return this.companyResearch(ctx);
      case 'referral':
        return this.referral(ctx);
      case 'hr_outreach':
        return this.hrOutreach(ctx);
      case 'resume':
        return this.resume(ctx);
      case 'application_prepare':
        return this.applicationPrepare(ctx);
      default:
        return { skipped: true, reason: `No tool adapter for ${agentKey}` };
    }
  }

  private async career(ctx: AgentToolContext) {
    // Prisma-only so the worker does not import CareerModule/Uploads/R2.
    const profile = await this.prisma.careerProfile.findUnique({
      where: { userId: ctx.userId },
      select: {
        currentRole: true,
        city: true,
        country: true,
        summary: true,
      },
    });
    const result = {
      currentRole: profile?.currentRole ?? null,
      city: profile?.city ?? null,
      country: profile?.country ?? null,
      summary: profile?.summary?.slice(0, 400) ?? null,
      // Never expose current employer into agent workspace outputs.
      hasProfile: Boolean(profile),
    };
    ctx.shared.career = result;
    return result;
  }

  private async discovery(ctx: AgentToolContext) {
    const connections = await this.sources.listConnections(ctx.userId);
    const enabled = connections.filter((item) => item.enabled);
    const first = enabled[0];
    let sync: Record<string, unknown> | null = null;
    if (first) {
      try {
        const enqueued = await this.sources.enqueueSync(ctx.userId, first.id);
        sync = {
          connectionId: first.id,
          connectionName: first.name,
          taskId: enqueued.taskId,
          syncRunId: enqueued.syncRunId,
          status: enqueued.status,
        };
      } catch (error) {
        sync = {
          connectionId: first.id,
          error: error instanceof Error ? error.message : 'sync enqueue failed',
        };
      }
    }
    const result = {
      enabledConnections: enabled.map((item) => ({
        id: item.id,
        name: item.name,
        healthStatus: item.healthStatus,
      })),
      sync,
    };
    ctx.shared.discovery = result;
    return result;
  }

  private async matching(ctx: AgentToolContext) {
    const page = await this.jobs.listForUser(ctx.userId, { page: 1, limit: 5 });
    const top = page.items.slice(0, 5).map((match) => ({
      jobPostingId: match.jobPostingId,
      title: match.jobPosting?.title,
      companyName: match.jobPosting?.companyName,
      companyId: match.jobPosting?.companyId ?? null,
      scoreTotal: match.scoreTotal,
      recommendation: match.recommendation,
    }));
    const result = { total: page.total, top };
    ctx.shared.matching = result;
    if (top[0]?.jobPostingId) {
      ctx.shared.primaryJobPostingId = top[0].jobPostingId;
      ctx.shared.primaryCompanyId = top[0].companyId;
    }
    return result;
  }

  private async companyResearch(ctx: AgentToolContext) {
    const jobPostingId =
      (ctx.shared.primaryJobPostingId as string | undefined) ?? null;
    if (!jobPostingId) {
      return { skipped: true, reason: 'No matched job for company research' };
    }
    const intel = await this.companyIntel.getCompanyForJob(
      ctx.userId,
      jobPostingId,
    );
    const result = {
      companyId: intel.id,
      name: intel.name,
      domain: intel.domain,
      potentialDepartments: intel.potentialEmployeesByDepartment.length,
      verifiedDepartments: intel.verifiedReferralsByDepartment.length,
      contacts: intel.contacts.length,
    };
    ctx.shared.company = result;
    ctx.shared.primaryCompanyId = intel.id;
    return result;
  }

  private async referral(ctx: AgentToolContext) {
    const companyId = ctx.shared.primaryCompanyId as string | undefined;
    if (!companyId) {
      return { skipped: true, reason: 'No company for referral lookup' };
    }
    const company = await this.companyIntel.getCompany(companyId);
    const result = {
      companyId,
      verifiedReferralsByDepartment: company.verifiedReferralsByDepartment,
      note: 'Verified referrals only — never invent contacts',
    };
    ctx.shared.referral = result;
    return result;
  }

  private async hrOutreach(ctx: AgentToolContext) {
    // Draft only — send remains approval-gated elsewhere.
    const jobPostingId = ctx.shared.primaryJobPostingId as string | undefined;
    const companyId = ctx.shared.primaryCompanyId as string | undefined;
    if (!jobPostingId && !companyId) {
      return { skipped: true, reason: 'No job/company for outreach draft' };
    }

    try {
      const draft = await this.outreach.create(ctx.userId, {
        kind: jobPostingId ? 'job_specific' : 'proactive',
        jobPostingId,
        companyId: companyId ?? undefined,
      });
      const result = {
        draftId: draft.id,
        status: draft.status,
        subject: draft.subject,
        sendDeferred: true,
        note: 'Draft created only; Gmail send still requires explicit approve-send',
      };
      ctx.shared.outreach = result;
      return result;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Outreach draft failed';
      this.logger.warn(`hr_outreach tool: ${message}`);
      return { skipped: true, reason: message };
    }
  }

  private async resume(ctx: AgentToolContext) {
    const resumes = await this.prisma.resume.findMany({
      where: { userId: ctx.userId },
      orderBy: [{ isDefault: 'desc' }, { version: 'desc' }],
      select: {
        id: true,
        title: true,
        version: true,
        isDefault: true,
      },
    });
    const defaultResume =
      resumes.find((item) => item.isDefault) ?? resumes[0] ?? null;
    const result = {
      resumeId: defaultResume?.id ?? null,
      title: defaultResume?.title ?? null,
      version: defaultResume?.version ?? null,
    };
    ctx.shared.resume = result;
    return result;
  }

  private async applicationPrepare(ctx: AgentToolContext) {
    const jobPostingId = ctx.shared.primaryJobPostingId as string | undefined;
    if (!jobPostingId) {
      return { skipped: true, reason: 'No matched job for application prepare' };
    }
    try {
      const created = await this.applications.create(ctx.userId, {
        jobPostingId,
        resumeId: (ctx.shared.resume as { resumeId?: string } | undefined)
          ?.resumeId,
      });
      const prepared = await this.applications.prepareSync(
        ctx.userId,
        created.id,
      );
      const result = {
        applicationId: prepared.id,
        status: prepared.status,
        channelKind: prepared.channelKind,
        prepareRevision: prepared.prepareRevision,
        note: 'Prepared only; submit remains manual/approval-gated',
      };
      ctx.shared.application = result;
      return result;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Application prepare failed';
      this.logger.warn(`application_prepare tool: ${message}`);
      return { skipped: true, reason: message };
    }
  }
}
