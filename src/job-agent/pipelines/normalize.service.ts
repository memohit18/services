import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  classifyForUser,
  loadUserEligibilityContext,
} from './eligibility-context';
import { classifyEligibility } from './eligibility.util';
import { buildJobFingerprint } from './fingerprint.util';
import { isDigestAggregateTitle } from '../connectors/gmail-alerts.digest';
import { isGarbageJobTitle } from '../connectors/gmail-alerts.quality';
import {
  domainFromUrl,
  normalizeCompanyName,
  normalizeEmploymentType,
  normalizeTitle,
} from './normalize.util';

export type NormalizeResult = {
  jobPostingId: string;
  fingerprint: string;
  companyId: string | null;
  remoteClass: string | null;
  geoEligibility: string | null;
  status: string;
  issues: string[];
};

@Injectable()
export class NormalizeService {
  constructor(private readonly prisma: PrismaService) {}

  async normalizeJobPosting(
    jobPostingId: string,
    userId?: string | null,
  ): Promise<NormalizeResult> {
    const posting = await this.prisma.jobPosting.findUnique({
      where: { id: jobPostingId },
    });
    if (!posting) {
      throw new NotFoundException('Job posting not found');
    }

    const issues: string[] = [];
    const title = normalizeTitle(posting.title);
    const companyName =
      normalizeCompanyName(posting.companyName) || posting.companyName;
    const employmentType = normalizeEmploymentType(posting.employmentType);

    if (!title) issues.push('missing_title');
    if (!companyName) issues.push('missing_company');
    if (!posting.descriptionText && !posting.applyUrl && !posting.sourceUrl) {
      issues.push('missing_content');
    }
    // Weekly digest / list emails are not individual roles.
    if (isDigestAggregateTitle(title || posting.title)) {
      issues.push('digest_aggregate');
    }
    // Opaque tracking tokens used as titles (e.g. base64 click IDs).
    if (isGarbageJobTitle(title || posting.title)) {
      issues.push('garbage_title');
    }

    const eligibility = userId
      ? classifyForUser(
          {
            locationText: posting.locationText,
            descriptionText: posting.descriptionText,
          },
          await loadUserEligibilityContext(this.prisma, userId),
        )
      : classifyEligibility({
          locationText: posting.locationText,
          descriptionText: posting.descriptionText,
          remoteOnly: true,
        });

    const fingerprint = buildJobFingerprint({
      title,
      companyName,
      applyUrl: posting.applyUrl,
      sourceUrl: posting.sourceUrl,
      remoteClass: eligibility.remoteClass,
    });

    const companyId = await this.resolveCompanyId({
      companyName,
      applyUrl: posting.applyUrl,
      sourceUrl: posting.sourceUrl,
    });

    // If fingerprint collides with another posting, keep the existing canonical id
    // and mark this one archived after merging source links.
    const conflicting = await this.prisma.jobPosting.findFirst({
      where: {
        fingerprint,
        NOT: { id: posting.id },
      },
      select: { id: true },
    });

    if (conflicting) {
      await this.mergeIntoCanonical(posting.id, conflicting.id);
      const canonical = await this.prisma.jobPosting.findUniqueOrThrow({
        where: { id: conflicting.id },
      });
      return {
        jobPostingId: canonical.id,
        fingerprint: canonical.fingerprint,
        companyId: canonical.companyId,
        remoteClass: canonical.remoteClass,
        geoEligibility: canonical.geoEligibility,
        status: canonical.status,
        issues: [...issues, 'merged_duplicate'],
      };
    }

    const status =
      issues.includes('missing_title') ||
      issues.includes('missing_company') ||
      issues.includes('digest_aggregate') ||
      issues.includes('garbage_title')
        ? 'rejected'
        : eligibility.geoEligibility === 'ineligible'
          ? 'rejected'
          : 'active';

    const updated = await this.prisma.jobPosting.update({
      where: { id: posting.id },
      data: {
        title,
        companyName,
        companyId,
        employmentType,
        fingerprint,
        remoteClass: eligibility.remoteClass,
        geoEligibility: eligibility.geoEligibility,
        geoNotes: eligibility.geoNotes,
        status,
      },
    });

    await this.prisma.jobValidationRun.create({
      data: {
        jobPostingId: updated.id,
        status: status === 'rejected' ? 'invalid' : 'normalized',
        remoteClass: updated.remoteClass,
        geoEligibility: updated.geoEligibility,
        geoNotes: updated.geoNotes,
        issuesJson: issues as unknown as Prisma.InputJsonValue,
      },
    });

    return {
      jobPostingId: updated.id,
      fingerprint: updated.fingerprint,
      companyId: updated.companyId,
      remoteClass: updated.remoteClass,
      geoEligibility: updated.geoEligibility,
      status: updated.status,
      issues,
    };
  }

  async validateJobPosting(jobPostingId: string, userId?: string | null) {
    const normalized = await this.normalizeJobPosting(jobPostingId, userId);
    const valid =
      normalized.status === 'active' &&
      !normalized.issues.includes('missing_title') &&
      !normalized.issues.includes('missing_company');

    await this.prisma.jobValidationRun.create({
      data: {
        jobPostingId: normalized.jobPostingId,
        status: valid ? 'valid' : 'invalid',
        remoteClass: normalized.remoteClass,
        geoEligibility: normalized.geoEligibility,
        geoNotes: null,
        issuesJson: normalized.issues as unknown as Prisma.InputJsonValue,
      },
    });

    return {
      ...normalized,
      valid,
    };
  }

  private async resolveCompanyId(input: {
    companyName: string;
    applyUrl: string | null;
    sourceUrl: string | null;
  }) {
    const domain =
      domainFromUrl(input.applyUrl) ?? domainFromUrl(input.sourceUrl);

    if (domain) {
      const byDomain = await this.prisma.company.findUnique({
        where: { domain },
      });
      if (byDomain) return byDomain.id;
    }

    const normalized = normalizeCompanyName(input.companyName).toLowerCase();
    if (normalized) {
      const existing = await this.prisma.company.findFirst({
        where: {
          name: { equals: input.companyName, mode: 'insensitive' },
        },
      });
      if (existing) {
        if (domain && !existing.domain) {
          await this.prisma.company.update({
            where: { id: existing.id },
            data: { domain },
          });
        }
        return existing.id;
      }
    }

    if (!input.companyName.trim()) return null;

    const created = await this.prisma.company.create({
      data: {
        name: normalizeCompanyName(input.companyName) || input.companyName,
        domain,
      },
    });
    return created.id;
  }

  private async mergeIntoCanonical(duplicateId: string, canonicalId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.jobPostingSource.updateMany({
        where: { jobPostingId: duplicateId },
        data: { jobPostingId: canonicalId },
      });
      await tx.jobRawListing.updateMany({
        where: { jobPostingId: duplicateId },
        data: { jobPostingId: canonicalId },
      });

      const dupMatches = await tx.jobMatch.findMany({
        where: { jobPostingId: duplicateId },
      });
      for (const match of dupMatches) {
        const existing = await tx.jobMatch.findUnique({
          where: {
            userId_jobPostingId: {
              userId: match.userId,
              jobPostingId: canonicalId,
            },
          },
        });
        if (existing) {
          await tx.jobMatch.delete({ where: { id: match.id } });
        } else {
          await tx.jobMatch.update({
            where: { id: match.id },
            data: { jobPostingId: canonicalId },
          });
        }
      }

      const dupApps = await tx.jobApplication.findMany({
        where: { jobPostingId: duplicateId },
      });
      for (const app of dupApps) {
        const existing = await tx.jobApplication.findUnique({
          where: {
            userId_jobPostingId: {
              userId: app.userId,
              jobPostingId: canonicalId,
            },
          },
        });
        if (existing) {
          await tx.jobApplication.delete({ where: { id: app.id } });
        } else {
          await tx.jobApplication.update({
            where: { id: app.id },
            data: { jobPostingId: canonicalId },
          });
        }
      }

      await tx.jobPosting.update({
        where: { id: duplicateId },
        data: { status: 'archived' },
      });
    });
  }
}
