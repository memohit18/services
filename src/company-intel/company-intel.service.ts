import {
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { BACKGROUND_TASK_TYPES } from '../job-agent/job-agent.constants';
import { BackgroundTasksService } from '../job-agent/tasks/tasks.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  classifyDepartment,
  extractEmails,
  inferContactTitle,
} from './department.util';
import { ProviderUsageService } from './provider-usage.service';

const COUNT_KIND = {
  potentialEmployees: 'potential_employees',
  verifiedReferrals: 'verified_referrals',
} as const;

@Injectable()
export class CompanyIntelService {
  private readonly logger = new Logger(CompanyIntelService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly providerUsage: ProviderUsageService,
    private readonly backgroundTasks: BackgroundTasksService,
  ) {}

  async getCompany(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      include: {
        departmentSnapshots: {
          orderBy: { checkedAt: 'desc' },
          take: 20,
        },
        recruitmentContacts: {
          orderBy: { updatedAt: 'desc' },
          take: 50,
        },
        referralDiscoveryRuns: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });
    if (!company) {
      throw new NotFoundException('Company not found');
    }

    const potentialEmployees = company.departmentSnapshots.filter(
      (snap) => snap.countKind === COUNT_KIND.potentialEmployees,
    );
    const verifiedReferrals = company.departmentSnapshots.filter(
      (snap) => snap.countKind === COUNT_KIND.verifiedReferrals,
    );

    return {
      id: company.id,
      name: company.name,
      domain: company.domain,
      linkedinUrl: company.linkedinUrl,
      careersUrl: company.careersUrl,
      potentialEmployeesByDepartment: potentialEmployees.map((snap) => ({
        department: snap.department,
        potentialEmployeeCount: snap.count,
        source: snap.source,
        confidence: snap.confidence,
        notes: snap.notes,
        checkedAt: snap.checkedAt,
        expiresAt: snap.expiresAt,
        label: 'Potential employees (not verified referrals)',
      })),
      verifiedReferralsByDepartment: verifiedReferrals.map((snap) => ({
        department: snap.department,
        verifiedReferralCount: snap.count,
        source: snap.source,
        confidence: snap.confidence,
        notes: snap.notes,
        checkedAt: snap.checkedAt,
        expiresAt: snap.expiresAt,
        label: 'Verified referral connections',
      })),
      contacts: company.recruitmentContacts,
      recentDiscoveryRuns: company.referralDiscoveryRuns,
    };
  }

  async getCompanyForJob(userId: string, jobPostingId: string) {
    const match = await this.prisma.jobMatch.findUnique({
      where: {
        userId_jobPostingId: { userId, jobPostingId },
      },
      include: {
        jobPosting: true,
      },
    });
    if (!match) {
      throw new NotFoundException('Job not found for user');
    }

    let companyId = match.jobPosting.companyId;
    if (!companyId) {
      const created = await this.prisma.company.create({
        data: {
          name: match.jobPosting.companyName,
        },
      });
      await this.prisma.jobPosting.update({
        where: { id: jobPostingId },
        data: { companyId: created.id },
      });
      companyId = created.id;
    }

    return this.getCompany(companyId);
  }

  async enqueueRefresh(
    userId: string,
    companyId: string,
    jobPostingId?: string,
  ) {
    await this.requireCompany(companyId);
    const task = await this.backgroundTasks.enqueueTask({
      userId,
      type: BACKGROUND_TASK_TYPES.intel,
      payload: {
        companyId,
        jobPostingId: jobPostingId ?? null,
      },
    });
    return { taskId: task.id, companyId };
  }

  async refreshIntel(input: {
    companyId: string;
    jobPostingId?: string | null;
    requestedBy?: string | null;
    backgroundTaskId?: string | null;
  }) {
    const company = await this.requireCompany(input.companyId);
    const cacheTtlHours =
      this.config.get<number>('jobAgent.intelCacheTtlHours') ?? 24;

    const fresh = await this.prisma.companyDepartmentSnapshot.findFirst({
      where: {
        companyId: company.id,
        checkedAt: {
          gte: new Date(Date.now() - cacheTtlHours * 60 * 60 * 1000),
        },
      },
      orderBy: { checkedAt: 'desc' },
    });

    const run = await this.prisma.referralDiscoveryRun.create({
      data: {
        companyId: company.id,
        provider: 'heuristic_jd',
        status: 'running',
        requestedBy: input.requestedBy ?? null,
        backgroundTaskId: input.backgroundTaskId ?? null,
        cacheHit: Boolean(fresh),
        startedAt: new Date(),
      },
    });

    try {
      if (fresh) {
        const contacts = await this.extractContactsFromJobs(
          company.id,
          input.jobPostingId,
        );
        await this.prisma.referralDiscoveryRun.update({
          where: { id: run.id },
          data: {
            status: 'succeeded',
            finishedAt: new Date(),
            cacheHit: true,
            resultJson: {
              cacheHit: true,
              contactsFound: contacts.length,
              note: 'Used cached department snapshots; contacts refreshed from JD',
            } as Prisma.InputJsonValue,
          },
        });
        return this.getCompany(company.id);
      }

      const posting = input.jobPostingId
        ? await this.prisma.jobPosting.findUnique({
            where: { id: input.jobPostingId },
          })
        : await this.prisma.jobPosting.findFirst({
            where: { companyId: company.id },
            orderBy: { updatedAt: 'desc' },
          });

      const department = classifyDepartment({
        title: posting?.title,
        descriptionText: posting?.descriptionText,
      });

      const providerResult = await this.tryPaidProvider(company.id, department);

      const checkedAt = new Date();
      const expiresAt = new Date(
        checkedAt.getTime() + cacheTtlHours * 60 * 60 * 1000,
      );

      await this.prisma.companyDepartmentSnapshot.create({
        data: {
          companyId: company.id,
          department,
          countKind: COUNT_KIND.potentialEmployees,
          count: providerResult.potentialEmployeeCount,
          source: providerResult.source,
          confidence: providerResult.confidence,
          notes: providerResult.notes,
          checkedAt,
          expiresAt,
        },
      });

      await this.prisma.companyDepartmentSnapshot.create({
        data: {
          companyId: company.id,
          department,
          countKind: COUNT_KIND.verifiedReferrals,
          count: 0,
          source: 'none',
          confidence: 1,
          notes:
            'No verified referral connections stored. Do not treat potential employee counts as referrals.',
          checkedAt,
          expiresAt,
        },
      });

      const contacts = await this.extractContactsFromJobs(
        company.id,
        input.jobPostingId ?? posting?.id,
      );

      await this.prisma.referralDiscoveryRun.update({
        where: { id: run.id },
        data: {
          status: 'succeeded',
          finishedAt: new Date(),
          provider: providerResult.source,
          resultJson: {
            department,
            potentialEmployeeCount: providerResult.potentialEmployeeCount,
            verifiedReferralCount: 0,
            contactsFound: contacts.length,
            providerUsed: providerResult.source,
            notes: providerResult.notes,
          } as Prisma.InputJsonValue,
        },
      });

      return this.getCompany(company.id);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Intel refresh failed';
      await this.prisma.referralDiscoveryRun.update({
        where: { id: run.id },
        data: {
          status: 'failed',
          finishedAt: new Date(),
          error: message,
        },
      });
      throw error;
    }
  }

  private async tryPaidProvider(companyId: string, department: string) {
    const apolloKey = this.config.get<string>('APOLLO_API_KEY');
    if (!apolloKey) {
      return {
        source: 'heuristic_jd',
        potentialEmployeeCount: 0,
        confidence: 0.2,
        notes:
          'Coverage unavailable: no paid people-data provider configured. Department classified from job text only. This is not a verified referral count.',
      };
    }

    const consume = await this.providerUsage.tryConsume('apollo');
    if (!consume.allowed) {
      this.logger.warn('Apollo daily limit reached; using heuristic fallback');
      return {
        source: 'heuristic_jd_limit',
        potentialEmployeeCount: 0,
        confidence: 0.2,
        notes: `Provider daily limit reached (${consume.usage.limit}/day). Coverage unavailable for potential employees in ${department}.`,
      };
    }

    return {
      source: 'apollo_reserved',
      potentialEmployeeCount: 0,
      confidence: 0.1,
      notes: `Provider key present and budget consumed for company ${companyId}, but live Apollo fetch is not enabled yet. Counts remain coverage-unavailable.`,
    };
  }

  private async extractContactsFromJobs(
    companyId: string,
    jobPostingId?: string | null,
  ) {
    const postings = jobPostingId
      ? await this.prisma.jobPosting.findMany({
          where: { id: jobPostingId },
        })
      : await this.prisma.jobPosting.findMany({
          where: { companyId },
          orderBy: { updatedAt: 'desc' },
          take: 5,
        });

    const created = [];
    for (const posting of postings) {
      const emails = extractEmails(posting.descriptionText);
      for (const email of emails) {
        const title = inferContactTitle(email, posting.descriptionText ?? '');
        const contact = await this.prisma.companyRecruitmentContact.upsert({
          where: {
            companyId_email: { companyId, email },
          },
          create: {
            companyId,
            email,
            title,
            department: 'talent',
            verificationStatus: 'publicly_listed',
            source: 'job_description',
            sourceUrl: posting.sourceUrl ?? posting.applyUrl,
            jobPostingId: posting.id,
            lastVerifiedAt: new Date(),
          },
          update: {
            title: title ?? undefined,
            verificationStatus: 'publicly_listed',
            sourceUrl: posting.sourceUrl ?? posting.applyUrl,
            jobPostingId: posting.id,
            lastVerifiedAt: new Date(),
          },
        });
        created.push(contact);
      }
    }
    return created;
  }

  private async requireCompany(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
    });
    if (!company) {
      throw new NotFoundException('Company not found');
    }
    return company;
  }
}
