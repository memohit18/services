import type { Prisma } from '@prisma/client';

/**
 * Whether a match belongs in the default Jobs feed given explore feedback.
 * Null / undefined feedback means the user has not dismissed the role.
 */
export function isJobFeedFeedbackVisible(
  feedbackStatus: string | null | undefined,
): boolean {
  return feedbackStatus == null || feedbackStatus !== 'dismissed';
}

/**
 * Prisma filter for listForUser.
 *
 * Do **not** use `NOT: { feedbackStatus: 'dismissed' }` — SQL three-valued
 * logic drops rows where `feedbackStatus` IS NULL (almost all new matches).
 */
export function jobFeedFeedbackWhere(): Prisma.JobMatchWhereInput {
  return {
    OR: [{ feedbackStatus: null }, { feedbackStatus: { not: 'dismissed' } }],
  };
}
