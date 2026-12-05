import { alertJobKey, BODY_TITLE_BOARDS, detectAlertBoard } from './gmail-alerts.boards';
import {
  inferEmploymentType,
  inferRemoteClass,
  normalizeLocationHint,
} from './gmail-alerts.extract';
import {
  isCtaOrChromeText,
  isGarbageJobTitle,
  isTrackingOrOpaqueJobUrl,
  isUsableCompanyName,
  isUsableJobTitle,
  titleFromJobSlug,
} from './gmail-alerts.quality';

export type ParsedJobCard = {
  title: string;
  companyName: string;
  locationText: string | null;
  employmentType: string | null;
  remoteClass: 'remote' | 'hybrid' | 'onsite' | null;
  descriptionText: string;
  applyUrl: string;
  sourceUrl: string;
  salaryText: string | null;
  board: string | null;
};

const JOB_URL_RE = /https?:\/\/[^\s<>"'\)\]]+/gi;

const META_LINE_RE =
  /(?:₹|\$|€|£|rs\.?\s*)?[0-9].{0,40}\|\s*.+\|\s*.+|remote only|onsite or remote|\d+\s+years?\s+of\s+exp/i;

const COMPANY_LINE_RE =
  /^(.{2,100}?)\s*\/\s*\d+\s*[-–—]\s*\d+\s+employees?\b/i;

const EMAIL_CHROME_RE =
  /\b(hi\s+\w+|i'?ve found|ready to interview|open to offers|closed to offers|updating your preferences|you'?re receiving this|unsubscribe|manage email preferences|actively hiring|growing fast|responds within|promoted|early stage)\b/i;

/**
 * Split invite/digest email bodies into validated job cards with real source URLs.
 * Handles Wellfound-style blocks:
 *   Title
 *   Company / 11-50 Employees
 *   ₹5L—₹13L | Remote only, India | 3 years of exp | Full-time
 *   https://wellfound.com/jobs/...
 */
export function parseJobCardsFromMessage(input: {
  subject: string;
  from: string;
  bodyText: string;
}): ParsedJobCard[] {
  const body = (input.bodyText || '').replace(/\r/g, '');
  if (!body.trim()) return [];

  const structured = parseStructuredCards(body);
  if (structured.length > 0) return structured;

  // Fallback: one card per job URL with nearby lines.
  return parseUrlAnchoredCards(body);
}

function parseStructuredCards(body: string): ParsedJobCard[] {
  const lines = body
    .split(/\n+/)
    .map((line) => cleanLine(line))
    .filter(Boolean);

  const cards: ParsedJobCard[] = [];
  const usedUrls = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!isUsableJobTitle(line) || isGarbageJobTitle(line)) continue;
    if (EMAIL_CHROME_RE.test(line) && !/\bat\b/i.test(line)) continue;

    const window = lines.slice(i, Math.min(lines.length, i + 10));
    const companyLine = window.find((item) => COMPANY_LINE_RE.test(item));
    const metaLine = window.find((item) => META_LINE_RE.test(item));
    const urlLine = window.find((item) => {
      const url = firstJobUrl(item);
      return url && !usedUrls.has(stableUrlKey(url));
    });

    // Need at least a job URL; company or meta strongly confirms a card.
    const applyUrl = urlLine ? firstJobUrl(urlLine) : null;
    if (!applyUrl || isTrackingOrOpaqueJobUrl(applyUrl)) continue;
    if (!companyLine && !metaLine && !titleFromJobSlugFromUrl(applyUrl)) {
      // Weak signal — skip unless URL slug itself is a strong title.
      continue;
    }

    const companyName =
      (companyLine && parseCompanyName(companyLine)) ||
      companyFromUrl(applyUrl) ||
      'Unknown company';

    // Body title wins on boards whose slugs are noisy (Naukri/Instahyre/…).
    const title = BODY_TITLE_BOARDS.has(detectAlertBoard({ url: applyUrl }))
      ? line
      : titleFromJobSlugFromUrl(applyUrl) || line;

    if (!isUsableJobTitle(title) || isGarbageJobTitle(title)) continue;

    const locationText = normalizeLocationHint(
      extractLocationFromMeta(metaLine) || extractLocationFromLines(window),
    );
    const employmentType =
      inferEmploymentType(metaLine || window.join(' ')) || 'full_time';
    const remoteClass = inferRemoteClass(locationText, metaLine || window.join(' '));
    const salaryText = extractSalary(metaLine);

    const descriptionText = [
      title,
      companyName !== 'Unknown company' ? `Company: ${companyName}` : null,
      locationText ? `Location: ${locationText}` : null,
      salaryText ? `Compensation: ${salaryText}` : null,
      remoteClass ? `Work model: ${remoteClass}` : null,
      employmentType
        ? `Employment: ${employmentType.replace(/_/g, ' ')}`
        : null,
      metaLine && metaLine !== locationText ? metaLine : null,
      `Apply: ${applyUrl}`,
    ]
      .filter(Boolean)
      .join('\n');

    usedUrls.add(stableUrlKey(applyUrl));
    cards.push({
      title,
      companyName: isUsableCompanyName(companyName)
        ? companyName
        : 'Unknown company',
      locationText,
      employmentType,
      remoteClass,
      descriptionText,
      applyUrl,
      sourceUrl: applyUrl,
      salaryText,
      board: boardFromUrl(applyUrl),
    });
  }

  return dedupeCards(cards);
}

function parseUrlAnchoredCards(body: string): ParsedJobCard[] {
  const urls = [...body.matchAll(JOB_URL_RE)]
    .map((match) => match[0])
    .map(sanitizeUrl)
    .filter((url): url is string => Boolean(url))
    .filter((url) => !isTrackingOrOpaqueJobUrl(url));

  const cards: ParsedJobCard[] = [];
  const seen = new Set<string>();

  for (const url of urls) {
    const key = stableUrlKey(url);
    if (seen.has(key)) continue;
    seen.add(key);

    const idx = body.indexOf(url);
    const before = body.slice(Math.max(0, idx - 500), idx);
    const lines = before
      .split(/\n+/)
      .map((line) => cleanLine(line))
      .filter(Boolean);

    let title: string | null = titleFromJobSlugFromUrl(url);
    let companyName: string | null = companyFromUrl(url);
    let metaLine: string | null = null;

    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (COMPANY_LINE_RE.test(line) && !companyName) {
        companyName = parseCompanyName(line);
        continue;
      }
      if (META_LINE_RE.test(line) && !metaLine) {
        metaLine = line;
        continue;
      }
      if (!title && isUsableJobTitle(line) && !isGarbageJobTitle(line)) {
        if (EMAIL_CHROME_RE.test(line) && !/\bat\b/i.test(line)) continue;
        title = line;
      }
    }

    if (!title || !isUsableJobTitle(title) || isGarbageJobTitle(title)) continue;

    const locationText = normalizeLocationHint(
      extractLocationFromMeta(metaLine) || extractLocationFromLines(lines),
    );
    const employmentType =
      inferEmploymentType(metaLine || lines.join(' ')) || null;
    const remoteClass = inferRemoteClass(
      locationText,
      metaLine || lines.join(' '),
    );
    const salaryText = extractSalary(metaLine);

    cards.push({
      title,
      companyName:
        companyName && isUsableCompanyName(companyName)
          ? companyName
          : 'Unknown company',
      locationText,
      employmentType,
      remoteClass,
      descriptionText: [
        title,
        companyName && isUsableCompanyName(companyName)
          ? `Company: ${companyName}`
          : null,
        locationText ? `Location: ${locationText}` : null,
        salaryText ? `Compensation: ${salaryText}` : null,
        remoteClass ? `Work model: ${remoteClass}` : null,
        employmentType
          ? `Employment: ${employmentType.replace(/_/g, ' ')}`
          : null,
        metaLine,
        `Apply: ${url}`,
      ]
        .filter(Boolean)
        .join('\n'),
      applyUrl: url,
      sourceUrl: url,
      salaryText,
      board: boardFromUrl(url),
    });
  }

  return dedupeCards(cards);
}

/** Final gate before a card becomes a feed listing. */
export function isValidJobCard(card: ParsedJobCard): boolean {
  if (!card.applyUrl || !card.sourceUrl) return false;
  if (isTrackingOrOpaqueJobUrl(card.applyUrl)) return false;
  if (!isUsableJobTitle(card.title) || isGarbageJobTitle(card.title)) {
    return false;
  }
  if (isCtaOrChromeText(card.title)) return false;
  // Prefer cards with company OR a strong board slug title.
  if (
    card.companyName === 'Unknown company' &&
    !titleFromJobSlugFromUrl(card.applyUrl)
  ) {
    return false;
  }
  // Reject seniority-only / fragment titles again.
  if (/^(senior|junior|staff|principal|lead|mid)$/i.test(card.title.trim())) {
    return false;
  }
  return true;
}

function parseCompanyName(line: string): string | null {
  const match = line.match(COMPANY_LINE_RE);
  if (!match?.[1]) return null;
  const name = match[1].trim().replace(/\s*\(backed by .+?\)$/i, '').trim();
  return isUsableCompanyName(name) ? name : null;
}

function extractLocationFromMeta(meta: string | null | undefined): string | null {
  if (!meta) return null;
  const parts = meta.split('|').map((part) => part.trim());
  const locationish = parts.find((part) =>
    /\b(remote|onsite|hybrid|india|usa|mumbai|bengaluru|bangalore|delhi|worldwide)\b/i.test(
      part,
    ),
  );
  return locationish || null;
}

function extractLocationFromLines(lines: string[]): string | null {
  for (const line of lines) {
    const hit = extractLocationFromMeta(line);
    if (hit) return hit;
  }
  return null;
}

function extractSalary(meta: string | null | undefined): string | null {
  if (!meta) return null;
  const match = meta.match(
    /((?:₹|\$|€|£|rs\.?\s*)\s*[0-9][\w.,]*\s*[–—-]\s*(?:₹|\$|€|£|rs\.?\s*)?\s*[0-9][\w.,]*)/i,
  );
  return match?.[1]?.trim() || null;
}

function firstJobUrl(line: string): string | null {
  const match = line.match(JOB_URL_RE);
  if (!match?.[0]) return null;
  return sanitizeUrl(match[0]);
}

function sanitizeUrl(raw: string): string | null {
  try {
    const url = new URL(raw.replace(/[),.;]+$/g, ''));
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.hash = '';
    for (const key of [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'trk',
      'from',
    ]) {
      url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return null;
  }
}

function stableUrlKey(url: string): string {
  return alertJobKey(url);
}

function titleFromJobSlugFromUrl(url: string): string | null {
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const titled = titleFromJobSlug(segments[i]);
      if (titled) return titled;
    }
    return null;
  } catch {
    return null;
  }
}

function companyFromUrl(url: string): string | null {
  try {
    const host = new URL(url).host.replace(/^www\./i, '');
    if (/(wellfound|angel|linkedin|indeed|jobtogether)/i.test(host)) {
      return null;
    }
    return null;
  } catch {
    return null;
  }
}

function boardFromUrl(url: string): string | null {
  try {
    const host = new URL(url).host.toLowerCase();
    if (host.includes('wellfound')) return 'wellfound';
    if (host.includes('angel.co')) return 'angel';
    if (host.includes('linkedin')) return 'linkedin';
    if (host.includes('greenhouse')) return 'greenhouse';
    if (host.includes('lever')) return 'lever';
    if (host.includes('ashby')) return 'ashby';
    return host;
  } catch {
    return null;
  }
}

function dedupeCards(cards: ParsedJobCard[]): ParsedJobCard[] {
  const byKey = new Map<string, ParsedJobCard>();
  for (const card of cards) {
    const key = `${stableUrlKey(card.applyUrl)}::${card.title.toLowerCase()}`;
    if (!byKey.has(key)) byKey.set(key, card);
  }
  return [...byKey.values()];
}

function cleanLine(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .replace(/^[-•*]+\s*/, '')
    .trim();
}
