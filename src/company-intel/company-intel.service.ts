import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { BACKGROUND_TASK_TYPES } from '../job-agent/job-agent.constants';
import { BackgroundTasksService } from '../job-agent/tasks/tasks.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApolloAccessError, ApolloClient } from './apollo.client';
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
    private readonly apollo: ApolloClient,
  ) {}

  /**
   * Set runtime Apollo key, health-check, and upsert Discovery connection row.
   * Never persists the raw API key.
   */
  async configureApolloKey(userId: string, apiKeyRaw: string) {
    const apiKey = apiKeyRaw?.trim();
    if (!apiKey || apiKey.length < 8) {
      throw new BadRequestException('apiKey is required');
    }

    this.apollo.setRuntimeApiKey(apiKey);

    let health = { healthy: false, isLoggedIn: false };
    let healthError: string | null = null;
    try {
      health = await this.apollo.healthCheck();
    } catch (error) {
      healthError =
        error instanceof Error ? error.message.slice(0, 280) : 'Apollo health failed';
      this.logger.warn(`Apollo health check failed: ${healthError}`);
    }

    const connection = await this.upsertApolloPeopleConnection(userId, health, {
      lastError: healthError,
    });

    return {
      configured: true,
      healthy: health.healthy,
      isLoggedIn: health.isLoggedIn,
      authHeader: 'x-api-key' as const,
      connectionId: connection.id,
      healthStatus: connection.healthStatus,
    };
  }

  async refreshApolloConnectionHealth(userId: string, connectionId: string) {
    const connection = await this.prisma.userJobSourceConnection.findFirst({
      where: { id: connectionId, userId },
      include: { sourceDefinition: true },
    });
    if (!connection || connection.sourceDefinition.key !== 'apollo') {
      throw new NotFoundException('Apollo connection not found');
    }

    if (!this.apollo.isConfigured()) {
      await this.prisma.userJobSourceConnection.update({
        where: { id: connection.id },
        data: {
          healthStatus: 'unhealthy',
          lastErrorAt: new Date(),
          lastError:
            'Apollo API key not configured for this process — use Manual import → Apollo',
        },
      });
      throw new ConflictException(
        'Apollo API key not configured for this process',
      );
    }

    try {
      const health = await this.apollo.healthCheck();
      const updated = await this.upsertApolloPeopleConnection(userId, health);
      return {
        taskId: null as string | null,
        syncRunId: null as string | null,
        connectionId: updated.id,
        status: 'succeeded' as const,
        healthOnly: true,
        healthy: health.healthy,
        isLoggedIn: health.isLoggedIn,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Apollo health check failed';
      await this.prisma.userJobSourceConnection.update({
        where: { id: connection.id },
        data: {
          healthStatus: 'unhealthy',
          lastErrorAt: new Date(),
          lastError: message.slice(0, 500),
        },
      });
      throw error;
    }
  }

  async upsertApolloPeopleConnection(
    userId: string,
    health: { healthy: boolean; isLoggedIn: boolean },
    opts?: { lastError?: string | null },
  ) {
    const definition = await this.prisma.jobSourceDefinition.upsert({
      where: { key: 'apollo' },
      create: {
        key: 'apollo',
        name: 'Apollo people data',
        category: 'people_intel',
        description:
          'Company people coverage via Apollo (x-api-key header only)',
        isActive: true,
        requiresApiKey: true,
        requiresOAuth: false,
      },
      update: {
        isActive: true,
        name: 'Apollo people data',
        category: 'people_intel',
        requiresApiKey: true,
        description:
          'Company people coverage via Apollo (x-api-key header only)',
      },
    });

    const healthStatus =
      health.healthy && health.isLoggedIn
        ? 'healthy'
        : health.healthy
          ? 'degraded'
          : 'unhealthy';

    const configJson = {
      configured: true,
      authHeader: 'x-api-key',
    } as Prisma.InputJsonValue;

    const errorMessage =
      healthStatus === 'healthy'
        ? null
        : opts?.lastError ||
          'Apollo auth/health did not confirm login';

    const existing = await this.prisma.userJobSourceConnection.findFirst({
      where: {
        userId,
        sourceDefinitionId: definition.id,
        name: 'default',
      },
    });

    if (existing) {
      return this.prisma.userJobSourceConnection.update({
        where: { id: existing.id },
        data: {
          enabled: true,
          healthStatus,
          configJson,
          lastSuccessAt:
            healthStatus === 'healthy' ? new Date() : existing.lastSuccessAt,
          lastErrorAt: healthStatus === 'healthy' ? null : new Date(),
          lastError: errorMessage,
        },
        include: { sourceDefinition: true },
      });
    }

    return this.prisma.userJobSourceConnection.create({
      data: {
        userId,
        sourceDefinitionId: definition.id,
        name: 'default',
        enabled: true,
        healthStatus,
        configJson,
        lastSuccessAt: healthStatus === 'healthy' ? new Date() : null,
        lastErrorAt: healthStatus === 'healthy' ? null : new Date(),
        lastError: errorMessage,
      },
      include: { sourceDefinition: true },
    });
  }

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

      const providerResult = await this.tryPaidProvider({
        companyId: company.id,
        companyName: company.name,
        domain: company.domain,
        department,
      });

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

  private async tryPaidProvider(input: {
    companyId: string;
    companyName: string;
    domain?: string | null;
    department: string;
  }) {
    if (!this.apollo.isConfigured()) {
      return {
        source: 'heuristic_jd',
        potentialEmployeeCount: 0,
        confidence: 0.2,
        notes:
          'Coverage unavailable: no paid people-data provider configured. Department classified from job text only. This is not a verified referral count.',
      };
    }

    const usage = await this.providerUsage.getUsage('apollo');
    if (usage.exhausted) {
      this.logger.warn('Apollo daily limit reached; using heuristic fallback');
      return {
        source: 'heuristic_jd_limit',
        potentialEmployeeCount: 0,
        confidence: 0.2,
        notes: `Provider daily limit reached (${usage.limit}/day). Coverage unavailable for potential employees in ${input.department}.`,
      };
    }

    try {
      const health = await this.apollo.healthCheck();
      if (!health.healthy || !health.isLoggedIn) {
        return {
          source: 'apollo_auth',
          potentialEmployeeCount: 0,
          confidence: 0.1,
          notes:
            'Apollo API key is set but auth/health did not confirm a logged-in session.',
        };
      }

      let domain = input.domain?.trim() || null;
      let orgEmployees: number | null = null;
      let orgError: string | null = null;

      try {
        const org = await this.apollo.enrichOrganization({
          name: input.companyName,
          domain,
        });
        if (org?.primary_domain && !domain) {
          domain = org.primary_domain;
        }
        if (org && (domain || org.name?.trim())) {
          await this.prisma.company.update({
            where: { id: input.companyId },
            data: {
              ...(domain ? { domain } : {}),
              ...(org.name?.trim() ? { name: org.name.trim() } : {}),
            },
          });
        }
        if (typeof org?.estimated_num_employees === 'number') {
          orgEmployees = org.estimated_num_employees;
        }
      } catch (error) {
        if (error instanceof ApolloAccessError) {
          orgError = error.message;
          // Continue to people search; some keys allow search but not org enrich.
        } else {
          throw error;
        }
      }

      const people = await this.apollo.searchPeopleCoverage({
        companyName: input.companyName,
        domain,
        department: input.department,
      });

      // Only burn daily budget after a successful paid-path response.
      await this.providerUsage.tryConsume('apollo');

      const potentialEmployeeCount = Math.max(
        people.totalEntries,
        people.totalEntries === 0 && orgEmployees != null
          ? Math.min(orgEmployees, 25)
          : 0,
      );

      return {
        source: 'apollo',
        potentialEmployeeCount,
        confidence: people.totalEntries > 0 ? 0.7 : orgEmployees ? 0.45 : 0.3,
        notes:
          people.totalEntries > 0
            ? `Apollo people search found ~${people.totalEntries} ${input.department} profiles (not verified referrals). Sample titles: ${
                people.peopleSample
                  .map((person) => person.title)
                  .filter(Boolean)
                  .slice(0, 3)
                  .join(', ') || 'n/a'
              }.`
            : orgEmployees != null
              ? `Apollo org enrich estimated ~${orgEmployees} employees; no department-filtered people hits yet.`
              : `Apollo queried for ${input.companyName}; no people coverage returned for ${input.department}.${
                  orgError ? ` Org enrich note: ${orgError}` : ''
                }`,
      };
    } catch (error) {
      if (error instanceof ApolloAccessError) {
        this.logger.warn(`Apollo access blocked: ${error.code} ${error.message}`);
        return {
          source: `apollo_${error.code}`,
          potentialEmployeeCount: 0,
          confidence: 0.1,
          notes:
            error.code === 'plan'
              ? 'Apollo key works, but this Free plan cannot access people/org search APIs. Upgrade Apollo or use a paid/master key with those endpoint scopes.'
              : error.code === 'scope'
                ? 'Apollo key is missing required endpoint scopes (organizations/enrich and/or mixed_people/api_search). Create a key that includes those endpoints.'
                : error.message,
        };
      }
      const message =
        error instanceof Error ? error.message : 'Apollo request failed';
      this.logger.warn(`Apollo fetch failed: ${message}`);
      return {
        source: 'apollo_error',
        potentialEmployeeCount: 0,
        confidence: 0.15,
        notes: `Apollo call failed: ${message}`,
      };
    }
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
