import { PrismaService } from '../../prisma/prisma.service';
import {
  classifyEligibility,
  resolveWorkAuthCountries,
  type EligibilityInput,
  type EligibilityResult,
} from './eligibility.util';

export type UserEligibilityContext = {
  remoteOnly: boolean;
  workAuthorizationCountries: string[];
  homeCountry: string | null;
};

export async function loadUserEligibilityContext(
  prisma: PrismaService,
  userId: string,
): Promise<UserEligibilityContext> {
  const [profile, preferences] = await Promise.all([
    prisma.careerProfile.findUnique({
      where: { userId },
      select: { country: true },
    }),
    prisma.careerPreference.findUnique({
      where: { userId },
      select: {
        remoteOnly: true,
        workAuthorizationCountries: true,
      },
    }),
  ]);

  const remoteOnly = preferences?.remoteOnly ?? true;
  const homeCountry = profile?.country ?? null;
  const workAuthorizationCountries = resolveWorkAuthCountries({
    workAuthorizationCountries: asStringArray(
      preferences?.workAuthorizationCountries,
    ),
    homeCountry,
    remoteOnly,
  });

  return {
    remoteOnly,
    workAuthorizationCountries,
    homeCountry,
  };
}

export function classifyForUser(
  listing: {
    locationText?: string | null;
    descriptionText?: string | null;
  },
  ctx: UserEligibilityContext,
): EligibilityResult {
  const input: EligibilityInput = {
    locationText: listing.locationText,
    descriptionText: listing.descriptionText,
    remoteOnly: ctx.remoteOnly,
    workAuthorizationCountries: ctx.workAuthorizationCountries,
    homeCountry: ctx.homeCountry,
  };
  return classifyEligibility(input);
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}
