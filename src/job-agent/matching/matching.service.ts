import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { LlmService } from '../../common/ai/llm.service';
import { htmlToPlainText } from '../../common/utils/html-to-plain-text';
import { PrismaService } from '../../prisma/prisma.service';
import { isDigestAggregateTitle } from '../connectors/gmail-alerts.digest';
import {
  isCtaOrChromeText,
  isGarbageJobTitle,
} from '../connectors/gmail-alerts.quality';
import { DiscoveryPulseService } from '../discovery/discovery-pulse.service';
import { classifyEligibility } from '../pipelines/eligibility.util';
import {
  feedbackHardRejectReasons,
  parseFeedbackSignals,
} from './feedback-signals.util';
import { buildMatchPrompt, MatchLlmSchema } from './match.schema';
import {
  resolveSalaryTarget,
  scoreSalaryAgainstTarget,
} from './salary-target.util';

export type MatchForUserOptions = {
  /** When false, skip LLM soft scoring (used for fast preference re-sync). */
  useLlm?: boolean;
};

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function overlapScore(left: string[], right: string[]) {
  if (!left.length || !right.length) return 0;
  const rightSet = new Set(right.map((item) => item.toLowerCase()));
  const hits = left.filter((item) => rightSet.has(item.toLowerCase())).length;
  return Math.round((hits / Math.max(left.length, 1)) * 100);
}

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
    private readonly discoveryPulse: DiscoveryPulseService,
  ) {}

  async matchForUser(
    userId: string,
    jobPostingId: string,
    options?: MatchForUserOptions,
  ) {
    const useLlm = options?.useLlm !== false;

    const [profile, preferences, skills, posting] = await Promise.all([
      this.prisma.careerProfile.findUnique({ where: { userId } }),
      this.prisma.careerPreference.findUnique({ where: { userId } }),
      this.prisma.careerSkill.findMany({
        where: { userId },
        select: { name: true },
      }),
      this.prisma.jobPosting.findUnique({ where: { id: jobPostingId } }),
    ]);

    if (!posting) {
      throw new NotFoundException('Job posting not found');
    }

    const descriptionText = htmlToPlainText(posting.descriptionText);
    const preferredRoles = asStringArray(preferences?.preferredRoles);
    const preferredSkills = asStringArray(preferences?.preferredSkills);
    const preferredLocations = asStringArray(preferences?.preferredLocations);
    const skillNames = skills.map((skill) => skill.name);
    const remoteOnly = preferences?.remoteOnly ?? true;
    const feedbackSignals = parseFeedbackSignals(preferences?.feedbackSignals);
    const salaryTarget = resolveSalaryTarget({
      preferenceMinSalary: preferences?.minSalary,
      preferenceMaxSalary: preferences?.maxSalary,
      currentCtc: profile?.currentCtc,
      expectedMinCtc: profile?.expectedMinCtc,
      expectedMaxCtc: profile?.expectedMaxCtc,
      feedbackMinSalaryFloor: feedbackSignals.minSalaryFloor,
    });
    const effectiveMinSalary = salaryTarget.floor;

    // Re-classify against this user's work auth (prefs → profile country → IN)
    // so shared postings and older scrapes can't bypass India/visa rules.
    const liveEligibility = classifyEligibility({
      locationText: posting.locationText,
      descriptionText,
      remoteOnly,
      workAuthorizationCountries: asStringArray(
        preferences?.workAuthorizationCountries,
      ),
      homeCountry: profile?.country,
    });

    const nextStatus =
      liveEligibility.geoEligibility === 'ineligible'
        ? 'rejected'
        : posting.status === 'archived'
          ? 'archived'
          : liveEligibility.geoEligibility === 'eligible'
            ? 'active'
            : posting.status;

    if (
      liveEligibility.geoEligibility !== posting.geoEligibility ||
      liveEligibility.remoteClass !== posting.remoteClass ||
      liveEligibility.geoNotes !== posting.geoNotes ||
      nextStatus !== posting.status
    ) {
      await this.prisma.jobPosting.update({
        where: { id: posting.id },
        data: {
          remoteClass: liveEligibility.remoteClass,
          geoEligibility: liveEligibility.geoEligibility,
          geoNotes: liveEligibility.geoNotes,
          status: nextStatus,
        },
      });
    }

    const hardRejectReasons: string[] = [];

    // Gmail digests / CTA chrome / opaque tracking titles must not appear as roles.
    if (
      isDigestAggregateTitle(posting.title) ||
      isGarbageJobTitle(posting.title) ||
      isCtaOrChromeText(posting.title) ||
      isCtaOrChromeText(posting.companyName)
    ) {
      hardRejectReasons.push(
        isDigestAggregateTitle(posting.title)
          ? 'digest_aggregate'
          : isCtaOrChromeText(posting.title) ||
              isCtaOrChromeText(posting.companyName)
            ? 'cta_chrome'
            : 'garbage_title',
      );
      if (posting.status !== 'rejected' && posting.status !== 'archived') {
        await this.prisma.jobPosting.update({
          where: { id: posting.id },
          data: { status: 'rejected' },
        });
      }
    }

    if (liveEligibility.geoEligibility === 'ineligible') {
      hardRejectReasons.push('geo_ineligible');
    }
    if (liveEligibility.geoEligibility === 'needs_review') {
      hardRejectReasons.push('geo_needs_review');
    }
    if (nextStatus === 'rejected' || nextStatus === 'archived') {
      hardRejectReasons.push(`status_${nextStatus}`);
    }
    if (
      remoteOnly &&
      (liveEligibility.remoteClass === 'hybrid' ||
        liveEligibility.remoteClass === 'onsite' ||
        posting.remoteClass === 'hybrid' ||
        posting.remoteClass === 'onsite')
    ) {
      hardRejectReasons.push('remote_only_violation');
    }
    if (
      posting.employmentType &&
      posting.employmentType !== 'full_time' &&
      asStringArray(preferences?.employmentTypes).length > 0 &&
      !asStringArray(preferences?.employmentTypes).includes(
        posting.employmentType,
      )
    ) {
      hardRejectReasons.push('employment_type_mismatch');
    }

    const roleScore = overlapScore(
      preferredRoles,
      [posting.title, descriptionText].filter(Boolean) as string[],
    );
    // Role overlap against title tokens
    const titleTokens = posting.title.split(/[\s,/|-]+/).filter(Boolean);
    const roleTitleScore = overlapScore(preferredRoles, titleTokens);

    const allSkills = [...new Set([...preferredSkills, ...skillNames])];
    const description = `${posting.title} ${descriptionText}`;
    const skillHits = allSkills.filter((skill) =>
      description.toLowerCase().includes(skill.toLowerCase()),
    );
    const skillScore = allSkills.length
      ? Math.round((skillHits.length / allSkills.length) * 100)
      : 0;

    const locationHaystack =
      `${posting.locationText ?? ''} ${descriptionText}`.toLowerCase();
    const locationHits = preferredLocations.filter((loc) =>
      locationHaystack.includes(loc.toLowerCase()),
    );
    const locationScore = preferredLocations.length
      ? Math.round((locationHits.length / preferredLocations.length) * 100)
      : posting.geoEligibility === 'eligible'
        ? 70
        : 40;

    const salaryEval = scoreSalaryAgainstTarget({
      target: salaryTarget,
      salaryMin: posting.salaryMin,
      salaryMax: posting.salaryMax,
    });
    let salaryScore = salaryEval.salaryScore;
    if (salaryEval.hardReject && salaryEval.reason) {
      hardRejectReasons.push(salaryEval.reason);
    }

    hardRejectReasons.push(
      ...feedbackHardRejectReasons({
        signals: feedbackSignals,
        locationHaystack:
          `${posting.locationText ?? ''} ${descriptionText}`.toLowerCase(),
        descriptionHaystack:
          `${posting.title} ${posting.companyName} ${descriptionText}`.toLowerCase(),
        salaryMax: posting.salaryMax,
      }),
    );

    const hardRejected = hardRejectReasons.length > 0;

    const deterministicScore = hardRejected
      ? 0
      : Math.round(
          roleTitleScore * 0.35 +
            skillScore * 0.4 +
            locationScore * 0.15 +
            salaryScore * 0.1,
        );

    let recommendation: 'strong_apply' | 'apply' | 'maybe' | 'skip' = 'skip';
    if (!hardRejected) {
      if (deterministicScore >= 80) recommendation = 'strong_apply';
      else if (deterministicScore >= 60) recommendation = 'apply';
      else if (deterministicScore >= 35) recommendation = 'maybe';
      else recommendation = 'skip';
    }

    const deterministic = {
      hardRejected,
      hardRejectReasons,
      roleScore,
      roleTitleScore,
      skillScore,
      skillHits,
      locationScore,
      locationHits,
      salaryScore,
      salaryTarget,
      deterministicScore,
      recommendation,
    };

    let softScore = deterministicScore;
    let rationale = hardRejected
      ? liveEligibility.geoNotes &&
        hardRejectReasons.some((reason) => reason.startsWith('geo_'))
        ? liveEligibility.geoNotes
        : `Hard-filtered: ${hardRejectReasons.join(', ')}`
      : `Deterministic score ${deterministicScore}`;

    if (useLlm && !hardRejected && this.llm.isConfigured()) {
      this.discoveryPulse.beginAiWork('match_scorer');
      try {
        const raw = await this.llm.generateJson<unknown>(
          buildMatchPrompt({
            profile: {
              currentRole: profile?.currentRole,
              currentCompany: profile?.currentCompany,
              totalExperience: profile?.totalExperience,
              summary: profile?.summary,
              country: profile?.country,
              city: profile?.city,
            },
            preferences: {
              preferredRoles,
              preferredSkills,
              preferredLocations,
              remoteOnly,
              minSalary: effectiveMinSalary ?? preferences?.minSalary,
              maxSalary: salaryTarget.ceiling ?? preferences?.maxSalary,
              currentCtc: profile?.currentCtc,
              expectedMinCtc: profile?.expectedMinCtc,
              expectedMaxCtc: profile?.expectedMaxCtc,
              salaryTargetMode: salaryTarget.mode,
              salaryMargin: salaryTarget.margin,
              workAuthorizationCountries: asStringArray(
                preferences?.workAuthorizationCountries,
              ),
              feedbackSignals: {
                avoidLocations: feedbackSignals.avoidLocations,
                avoidNotes: feedbackSignals.avoidNotes.slice(-8),
                minSalaryFloor: feedbackSignals.minSalaryFloor,
                recent: feedbackSignals.recent.slice(-5),
              },
            },
            skills: skillNames,
            job: {
              title: posting.title,
              companyName: posting.companyName,
              locationText: posting.locationText,
              remoteClass: posting.remoteClass,
              geoEligibility: posting.geoEligibility,
              employmentType: posting.employmentType,
              salaryMin: posting.salaryMin,
              salaryMax: posting.salaryMax,
              salaryCurrency: posting.salaryCurrency,
              descriptionText: descriptionText.slice(0, 4000),
            },
            deterministic,
          }),
        );

        this.discoveryPulse.setAiProviderModel(
          this.llm.getLastUsedProvider(),
          this.llm.getLastUsedModel(),
        );

        const parsed = MatchLlmSchema.safeParse(raw);
        if (parsed.success) {
          // Soft score can refine only; hard rejects stay skip/0 above.
          softScore = Math.round(
            deterministicScore * 0.7 + parsed.data.softScore * 0.3,
          );
          recommendation = parsed.data.recommendation;
          rationale = parsed.data.rationale;
        }
      } catch (error) {
        this.logger.warn(
          `LLM match failed; using deterministic only: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      } finally {
        this.discoveryPulse.endAiWork({
          provider: this.llm.getLastUsedProvider(),
          model: this.llm.getLastUsedModel(),
        });
      }
    }

    if (hardRejected) {
      recommendation = 'skip';
      softScore = 0;
    }

    const scoresJson = {
      ...deterministic,
      softScore,
      llmUsed: useLlm && this.llm.isConfigured() && !hardRejected,
    };

    const match = await this.prisma.jobMatch.upsert({
      where: {
        userId_jobPostingId: { userId, jobPostingId: posting.id },
      },
      create: {
        userId,
        jobPostingId: posting.id,
        scoreTotal: softScore,
        scoresJson: scoresJson as Prisma.InputJsonValue,
        recommendation,
        rationale,
      },
      update: {
        scoreTotal: softScore,
        scoresJson: scoresJson as Prisma.InputJsonValue,
        recommendation,
        rationale,
      },
      include: {
        jobPosting: {
          include: {
            company: true,
            sources: {
              include: {
                sourceDefinition: { select: { key: true, name: true } },
              },
            },
          },
        },
      },
    });

    return match;
  }
}
