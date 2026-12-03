import type { DiscoveredListing } from './connector.types';
import {
  isDigestAggregateTitle,
  isDigestAlertMessage,
} from './gmail-alerts.digest';
import {
  isGarbageJobTitle,
  isTrackingOrOpaqueJobUrl,
  isUsableJobTitle,
} from './gmail-alerts.quality';
import type { GmailDiscoveryMessage } from '../../outreach/gmail.service';

const JOB_URL_RE = /https?:\/\/[^\s<>"'\)\]]+/gi;

const JOBISH_HOST_RE =
  /(linkedin\.com\/jobs|indeed\.com|glassdoor\.com|lever\.co|greenhouse\.io|ashbyhq\.com|otta\.com|wellfound\.com|angel\.co|jobtogether\.com|hirist\.tech|naukri\.com|dice\.com|builtin\.com|weworkremotely\.com|remoteok\.com|boards\.|careers\.|jobs\.|apply\.)/i;

const SKIP_URL_RE =
  /(unsubscribe|preferenc|privacy|terms|support|mailto:|cdn\.|static\.|pixel|tracking|facebook\.com|twitter\.com|instagram\.com|youtube\.com|linkedin\.com\/comm|accounts\.google)/i;

const TRACKING_STRIP_RE =
  /([?&](utm_[^=]+|trk|trackingId|e=[^&]+)=[^&]*)/gi;

const MAX_DIGEST_URLS = 30;
const MAX_SINGLE_URLS = 8;

export function parseJobAlertMessages(
  messages: GmailDiscoveryMessage[],
): DiscoveredListing[] {
  const byExternalId = new Map<string, DiscoveredListing>();

  for (const message of messages) {
    const digest = isDigestAlertMessage(message);
    const haystack = [message.subject, message.snippet, message.bodyText]
      .filter(Boolean)
      .join('\n');
    const urls = extractJobUrls(haystack, { digest });

    if (urls.length === 0) {
      // Never invent a posting from a weekly/list subject — those cards are empty.
      if (digest || isDigestAggregateTitle(message.subject)) continue;
      if (!/job/i.test(message.subject)) continue;
      const subjectTitle = cleanTitle(message.subject);
      // Subject-only without a usable role title → skip (no real job detail).
      if (!isUsableJobTitle(subjectTitle)) continue;

      const externalId = `gmail:${message.id}`;
      const locationText = extractLocationHint(
        message.subject,
        message.snippet,
        message.bodyText,
      );
      byExternalId.set(externalId, {
        externalId,
        title: subjectTitle,
        companyName: guessCompany(message.from, message.subject),
        locationText,
        descriptionText: message.snippet || message.bodyText.slice(0, 2000),
        applyUrl: null,
        sourceUrl: null,
        employmentType: null,
        remoteClass: null,
        payload: {
          gmailMessageId: message.id,
          from: message.from,
          subject: message.subject,
          internalDate: message.internalDate,
          digest: false,
        },
      });
      continue;
    }

    const limit = digest ? MAX_DIGEST_URLS : MAX_SINGLE_URLS;
    for (const url of urls.slice(0, limit)) {
      // Opaque click-trackers never resolve to a readable role — drop them.
      if (isTrackingOrOpaqueJobUrl(url)) continue;

      const externalId = `gmail:${stableUrlKey(url)}`;
      if (byExternalId.has(externalId)) continue;

      const extracted = extractListingNearUrl(
        message.bodyText || haystack,
        url,
      );
      const title = pickTitle({
        digest,
        subject: message.subject,
        url,
        nearbyTitle: extracted.title,
      });

      // No usable human title → do not create a junk card.
      if (!title || !isUsableJobTitle(title)) continue;
      if (isDigestAggregateTitle(title)) continue;

      const companyName =
        extracted.companyName ||
        guessCompany(message.from, extracted.title || message.subject);
      const locationText =
        extracted.locationText ||
        extractLocationHint(message.subject, message.snippet, message.bodyText);

      byExternalId.set(externalId, {
        externalId,
        title,
        companyName,
        locationText,
        descriptionText: [
          title,
          companyName !== 'Unknown company' ? `Company: ${companyName}` : null,
          locationText ? `Location: ${locationText}` : null,
          `Source email: ${message.from}`,
          digest
            ? `Digest: ${cleanTitle(message.subject)}`
            : cleanTitle(message.subject),
        ]
          .filter(Boolean)
          .join('\n'),
        applyUrl: url,
        sourceUrl: url,
        employmentType: extracted.employmentType,
        remoteClass: null,
        payload: {
          gmailMessageId: message.id,
          from: message.from,
          subject: message.subject,
          internalDate: message.internalDate,
          extractedUrl: url,
          digest,
        },
      });
    }
  }

  return [...byExternalId.values()];
}

function pickTitle(input: {
  digest: boolean;
  subject: string;
  url: string;
  nearbyTitle?: string | null;
}): string | null {
  const nearby = input.nearbyTitle?.trim() || null;
  if (nearby && isUsableJobTitle(nearby)) return nearby;

  if (!input.digest) {
    const cleaned = cleanTitle(input.subject);
    if (
      cleaned &&
      !/^job alert/i.test(cleaned) &&
      isUsableJobTitle(cleaned) &&
      !isDigestAggregateTitle(cleaned)
    ) {
      return cleaned;
    }
  }

  const fromUrl = titleFromUrl(input.url);
  if (fromUrl && isUsableJobTitle(fromUrl)) return fromUrl;

  return null;
}

function extractJobUrls(
  text: string,
  options: { digest: boolean },
): string[] {
  const found = text.match(JOB_URL_RE) ?? [];
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of found) {
    const url = sanitizeUrl(raw);
    if (!url) continue;
    if (SKIP_URL_RE.test(url)) continue;
    const jobish =
      JOBISH_HOST_RE.test(url) ||
      /\/jobs?\b/i.test(url) ||
      /\/apply\b/i.test(url);
    // Digests often link through aggregator hosts we don't know yet.
    if (!jobish && !options.digest) continue;
    if (!jobish && options.digest && !looksLikeJobLanding(url)) continue;
    const key = stableUrlKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(url);
  }
  return cleaned;
}

function looksLikeJobLanding(url: string): boolean {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    if (path === '/' || path.length < 2) return false;
    if (/(login|signup|about|blog|pricing|help)/i.test(path)) return false;
    if (isTrackingOrOpaqueJobUrl(url)) return false;
    return path.split('/').filter(Boolean).length >= 1;
  } catch {
    return false;
  }
}

function sanitizeUrl(raw: string): string | null {
  let value = raw.replace(/[),.;]+$/g, '');
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.hash = '';
    const drop = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'trk',
    ];
    for (const key of drop) url.searchParams.delete(key);
    return url.toString().replace(TRACKING_STRIP_RE, '');
  } catch {
    return null;
  }
}

function stableUrlKey(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

function guessCompany(from: string, subject: string): string {
  const atMatch = subject.match(/\bat\s+([A-Z][\w .&'-]{1,60})/);
  if (atMatch?.[1]) {
    const name = atMatch[1].trim();
    if (!isDigestAggregateTitle(name) && !/^jobtogether$/i.test(name)) {
      return name;
    }
  }

  const angle = from.match(/<([^>]+)>/);
  const email = (angle?.[1] || from).trim();
  const domain = email.includes('@') ? email.split('@')[1] : '';
  if (domain) {
    const root = domain.split('.')[0];
    const blocked = [
      'gmail',
      'googlemail',
      'yahoo',
      'outlook',
      'hotmail',
      'linkedin',
      'indeed',
      'glassdoor',
      'jobtogether',
      'notifier',
      'mail',
      'email',
      'news',
    ];
    if (root && !blocked.includes(root.toLowerCase())) {
      return root.charAt(0).toUpperCase() + root.slice(1);
    }
  }
  return 'Unknown company';
}

function titleFromUrl(url: string): string | null {
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    // Prefer slug segments that look like "senior-backend-engineer"
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const decoded = decodeURIComponent(segments[i])
        .replace(/[-_]+/g, ' ')
        .trim();
      if (!decoded || decoded.length < 3) continue;
      if (/^(job|jobs|apply|view|opening|id\d+|r|c|l|click)$/i.test(decoded)) {
        continue;
      }
      if (isGarbageJobTitle(decoded)) continue;
      if (isUsableJobTitle(decoded)) return decoded.slice(0, 120);
    }
    return null;
  } catch {
    return null;
  }
}

function cleanTitle(subject: string): string {
  return subject
    .replace(/^(re:|fwd:)\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

/** Pull role/company/location from text immediately before a job URL. */
function extractListingNearUrl(
  body: string,
  url: string,
): {
  title: string | null;
  companyName: string | null;
  locationText: string | null;
  employmentType: string | null;
} {
  const idx = body.indexOf(url);
  const windowStart = Math.max(0, (idx >= 0 ? idx : 0) - 320);
  const windowEnd = idx >= 0 ? idx : Math.min(body.length, 320);
  const nearby = body.slice(windowStart, windowEnd).replace(/\s+/g, ' ').trim();

  let title: string | null = null;
  let companyName: string | null = null;

  const atMatch = nearby.match(
    /([A-Z][^|\n]{2,80}?)\s+at\s+([A-Z][\w .&'-]{1,60})(?:\s*[-–—|,]|\s*$)/,
  );
  if (atMatch && isUsableJobTitle(atMatch[1])) {
    title = cleanTitle(atMatch[1]);
    companyName = atMatch[2].trim();
  }

  if (!title) {
    const pipeMatch = nearby.match(
      /([A-Z][^|\n]{2,80}?)\s*[|\-–—]\s*([A-Z][\w .&'-]{1,60})\s*$/,
    );
    if (
      pipeMatch &&
      isUsableJobTitle(pipeMatch[1]) &&
      !isDigestAggregateTitle(pipeMatch[1])
    ) {
      title = cleanTitle(pipeMatch[1]);
      companyName = pipeMatch[2].trim();
    }
  }

  if (!title) {
    const lines = body
      .slice(windowStart, windowEnd)
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (/^https?:\/\//i.test(line)) continue;
      if (isDigestAggregateTitle(line)) continue;
      if (isGarbageJobTitle(line)) continue;
      if (!isUsableJobTitle(line)) continue;
      if (line.length < 4 || line.length > 120) continue;
      if (
        /^(view|apply|remote|full.?time|part.?time|contract|location|company)\b/i.test(
          line,
        )
      ) {
        continue;
      }
      title = cleanTitle(line);
      break;
    }
  }

  const locationText = extractLocationHint('', '', nearby);
  const employmentType = /\bfull[-\s]?time\b/i.test(nearby)
    ? 'full_time'
    : /\bpart[-\s]?time\b/i.test(nearby)
      ? 'part_time'
      : /\bcontract\b/i.test(nearby)
        ? 'contract'
        : null;

  return {
    title: title && isUsableJobTitle(title) ? title : null,
    companyName:
      companyName && !/^jobtogether$/i.test(companyName) ? companyName : null,
    locationText,
    employmentType,
  };
}

/** Pull "Remote-USA" / "Remote (India)" style hints from alert subjects. */
function extractLocationHint(
  subject: string,
  snippet: string,
  bodyText: string,
): string | null {
  const haystack = [subject, snippet, bodyText.slice(0, 1500)]
    .filter(Boolean)
    .join('\n');

  const patterns = [
    /\bremote[\s/_-]*\(?(usa?|u\.s\.?a?|united states|india|canada|uk|europe|eu|worldwide|anywhere)\)?\b/i,
    /\b\(?(usa?|u\.s\.?a?|united states|india|canada|uk)\)?[\s/_-]*remote\b/i,
    /\b(work from anywhere|worldwide remote|remote worldwide)\b/i,
    /\blocation\s*[:\-]\s*([^\n|,;]{3,60})/i,
  ];

  for (const pattern of patterns) {
    const match = haystack.match(pattern);
    if (match?.[0]) return match[0].replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  return null;
}
