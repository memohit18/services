import type { DiscoveredListing } from './connector.types';
import { isDigestAggregateTitle } from './gmail-alerts.digest';
import {
  isCtaOrChromeText,
  isGarbageJobTitle,
  isTrackingOrOpaqueJobUrl,
  isUsableCompanyName,
  isUsableJobTitle,
} from './gmail-alerts.quality';

export type FeedValidationResult =
  | { ok: true }
  | { ok: false; reason: string };

const ATS_SOURCE_KEYS = new Set([
  'greenhouse',
  'lever',
  'ashby',
  'manual',
]);

/**
 * Final gate before a discovered listing enters the Jobs feed.
 * Runs after card/URL parsing so Discovery can show accepted vs rejected.
 * ATS boards (Greenhouse/Lever/Ashby) use a lighter gate than Gmail digests.
 */
export function validateListingForFeed(
  listing: DiscoveredListing,
  options?: { sourceKey?: string | null },
): FeedValidationResult {
  const title = (listing.title || '').trim();
  const company = (listing.companyName || '').trim();
  const applyUrl = (listing.applyUrl || listing.sourceUrl || '').trim();
  const sourceKey = (options?.sourceKey || '').trim().toLowerCase();
  const isAts = ATS_SOURCE_KEYS.has(sourceKey);

  if (!title) return { ok: false, reason: 'missing_title' };
  if (isDigestAggregateTitle(title)) {
    return { ok: false, reason: 'digest_aggregate_title' };
  }
  if (isCtaOrChromeText(title) || isGarbageJobTitle(title)) {
    return { ok: false, reason: 'invalid_title' };
  }
  if (/^(senior|junior|staff|principal|lead)$/i.test(title)) {
    return { ok: false, reason: 'seniority_only_title' };
  }
  // Gmail digests need stricter title heuristics; ATS titles are already curated.
  if (!isAts && !isUsableJobTitle(title)) {
    return { ok: false, reason: 'unusable_title' };
  }

  if (!applyUrl) return { ok: false, reason: 'missing_apply_url' };
  if (!isAts && isTrackingOrOpaqueJobUrl(applyUrl)) {
    return { ok: false, reason: 'tracking_url' };
  }
  if (!/^https?:\/\//i.test(applyUrl)) {
    return { ok: false, reason: 'bad_apply_url' };
  }
  if (
    /(unsubscribe|preferenc|settings\/email)/i.test(applyUrl)
  ) {
    return { ok: false, reason: 'non_job_url' };
  }

  if (company && isCtaOrChromeText(company)) {
    return { ok: false, reason: 'invalid_company' };
  }
  // Unknown company is allowed only when the URL slug carries a strong title.
  if (
    !isAts &&
    company &&
    company !== 'Unknown company' &&
    !isUsableCompanyName(company)
  ) {
    return { ok: false, reason: 'unusable_company' };
  }

  const description = (listing.descriptionText || '').toLowerCase();
  if (
    description.includes('ready to interview') &&
    description.includes('hi ') &&
    !listing.applyUrl
  ) {
    return { ok: false, reason: 'email_dump_description' };
  }

  return { ok: true };
}

export function summarizeValidationReasons(
  reasons: string[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const reason of reasons) {
    counts[reason] = (counts[reason] ?? 0) + 1;
  }
  return counts;
}
