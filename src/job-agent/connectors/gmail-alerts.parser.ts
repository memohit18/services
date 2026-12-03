import type { DiscoveredListing } from './connector.types';
import type { GmailDiscoveryMessage } from '../../outreach/gmail.service';

const JOB_URL_RE =
  /https?:\/\/[^\s<>"')\]]+/gi;

const JOBISH_HOST_RE =
  /(linkedin\.com\/jobs|indeed\.com|glassdoor\.com|lever\.co|greenhouse\.io|ashbyhq\.com|otta\.com|wellfound\.com|angel\.co|boards\.|careers\.|jobs\.|apply\.)/i;

const TRACKING_STRIP_RE = /([?&](utm_[^=]+|trk|trackingId|e=[^&]+)=[^&]*)/gi;

export function parseJobAlertMessages(
  messages: GmailDiscoveryMessage[],
): DiscoveredListing[] {
  const byExternalId = new Map<string, DiscoveredListing>();

  for (const message of messages) {
    const haystack = [message.subject, message.snippet, message.bodyText]
      .filter(Boolean)
      .join('\n');
    const urls = extractJobUrls(haystack);
    const companyGuess = guessCompany(message.from, message.subject);

    if (urls.length === 0) {
      // Subject-only fallback when body has no links but subject looks like an alert.
      if (!/job/i.test(message.subject)) continue;
      const externalId = `gmail:${message.id}`;
      const locationText = extractLocationHint(
        message.subject,
        message.snippet,
        message.bodyText,
      );
      byExternalId.set(externalId, {
        externalId,
        title: cleanTitle(message.subject),
        companyName: companyGuess,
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
        },
      });
      continue;
    }

    for (const url of urls.slice(0, 8)) {
      const externalId = `gmail:${stableUrlKey(url)}`;
      if (byExternalId.has(externalId)) continue;
      const locationText = extractLocationHint(
        message.subject,
        message.snippet,
        message.bodyText,
      );
      byExternalId.set(externalId, {
        externalId,
        title: titleFromSubjectOrUrl(message.subject, url),
        companyName: companyGuess,
        locationText,
        descriptionText: [
          message.subject,
          message.snippet,
          `Source email: ${message.from}`,
        ]
          .filter(Boolean)
          .join('\n'),
        applyUrl: url,
        sourceUrl: url,
        employmentType: null,
        remoteClass: null,
        payload: {
          gmailMessageId: message.id,
          from: message.from,
          subject: message.subject,
          internalDate: message.internalDate,
          extractedUrl: url,
        },
      });
    }
  }

  return [...byExternalId.values()];
}

function extractJobUrls(text: string): string[] {
  const found = text.match(JOB_URL_RE) ?? [];
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of found) {
    const url = sanitizeUrl(raw);
    if (!url) continue;
    if (!JOBISH_HOST_RE.test(url) && !/\/jobs?\b/i.test(url)) continue;
    const key = stableUrlKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(url);
  }
  return cleaned;
}

function sanitizeUrl(raw: string): string | null {
  let value = raw.replace(/[),.;]+$/g, '');
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.hash = '';
    // Drop common tracking params while keeping job ids.
    const drop = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'trk'];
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
  const atMatch = subject.match(/\bat\s+([A-Z][\w .&'-]{1,60})/i);
  if (atMatch?.[1]) return atMatch[1].trim();

  const angle = from.match(/<([^>]+)>/);
  const email = (angle?.[1] || from).trim();
  const domain = email.includes('@') ? email.split('@')[1] : '';
  if (domain) {
    const root = domain.split('.')[0];
    if (root && !['gmail', 'googlemail', 'yahoo', 'outlook', 'hotmail', 'linkedin', 'indeed', 'glassdoor'].includes(root.toLowerCase())) {
      return root.charAt(0).toUpperCase() + root.slice(1);
    }
  }
  return 'Unknown company';
}

function titleFromSubjectOrUrl(subject: string, url: string): string {
  const cleaned = cleanTitle(subject);
  if (cleaned && !/^job alert/i.test(cleaned)) return cleaned;
  try {
    const path = new URL(url).pathname.split('/').filter(Boolean).pop() || '';
    return decodeURIComponent(path).replace(/[-_]+/g, ' ').slice(0, 120) || cleaned || 'Job from Gmail alert';
  } catch {
    return cleaned || 'Job from Gmail alert';
  }
}

function cleanTitle(subject: string): string {
  return subject
    .replace(/^(re:|fwd:)\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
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
