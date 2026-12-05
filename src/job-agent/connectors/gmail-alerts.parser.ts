import type { GmailDiscoveryMessage } from '../../outreach/gmail.service';
import type { DiscoveredListing } from './connector.types';
import { parseBoardAlertCards } from './gmail-alerts.board-cards';
import {
  alertJobKey,
  BODY_TITLE_BOARDS,
  detectAlertBoard,
  parseAlertJobRef,
  PHASE3_JOB_HOST_RE,
} from './gmail-alerts.boards';
import {
  isValidJobCard,
  parseJobCardsFromMessage,
} from './gmail-alerts.cards';
import {
  isDigestAggregateTitle,
  isDigestAlertMessage,
} from './gmail-alerts.digest';
import {
  extractFieldsFromContext,
  extractFieldsFromUrl,
  mergeExtractedFields,
} from './gmail-alerts.extract';
import {
  isCtaOrChromeText,
  isGarbageJobTitle,
  isTrackingOrOpaqueJobUrl,
  isUsableCompanyName,
  isUsableJobTitle,
} from './gmail-alerts.quality';

const JOB_URL_RE = /https?:\/\/[^\s<>"'\)\]]+/gi;

const JOBISH_HOST_RE = PHASE3_JOB_HOST_RE;

const SKIP_URL_RE =
  /(unsubscribe|preferenc|privacy|terms|support|mailto:|cdn\.|static\.|pixel|tracking|facebook\.com|twitter\.com|instagram\.com|youtube\.com|linkedin\.com\/comm\/(?!jobs\/view)|accounts\.google|settings\/email)/i;

const TRACKING_STRIP_RE =
  /([?&](utm_[^=]+|trk|trackingId|e=[^&]+|from)=[^&]*)/gi;

const MAX_DIGEST_URLS = 30;
const MAX_SINGLE_URLS = 8;

export function parseJobAlertMessages(
  messages: GmailDiscoveryMessage[],
): DiscoveredListing[] {
  const byExternalId = new Map<string, DiscoveredListing>();

  for (const message of messages) {
    if (!isJobInviteOrAlertMessage(message)) continue;

    const digest = isDigestAlertMessage(message);
    const body = message.bodyText || '';

    // 1) LinkedIn / Naukri / Indeed / Instahyre: per-board block parsing keyed
    //    by the board's job id (title from the email body, never the slug).
    const boardCards = parseBoardAlertCards({
      subject: message.subject,
      from: message.from,
      bodyText: body,
    });

    // 2) Structured job cards (Wellfound photo-list emails, ATS invites, etc.)
    const genericCards = parseJobCardsFromMessage({
      subject: message.subject,
      from: message.from,
      bodyText: body,
    })
      .filter(isValidJobCard)
      // Board-parsed jobs already cover their own links.
      .filter(
        (card) => !parseAlertJobRef(card.applyUrl) || boardCards.length === 0,
      );

    const cards = [...boardCards, ...genericCards];

    if (cards.length > 0) {
      for (const card of cards) {
        const externalId = `gmail:${alertJobKey(card.applyUrl)}`;
        if (byExternalId.has(externalId)) continue;
        byExternalId.set(externalId, {
          externalId,
          title: card.title,
          companyName: card.companyName,
          locationText: card.locationText,
          descriptionText: card.descriptionText,
          applyUrl: card.applyUrl,
          sourceUrl: card.sourceUrl,
          employmentType: card.employmentType,
          remoteClass: card.remoteClass,
          payload: {
            gmailMessageId: message.id,
            from: message.from,
            subject: message.subject,
            internalDate: message.internalDate,
            extractedUrl: card.applyUrl,
            digest,
            invite: true,
            board: card.board,
            remoteClass: card.remoteClass,
            salaryText: card.salaryText,
            parsedVia: boardCards.includes(card) ? 'board_card' : 'job_card',
            validated: true,
          },
        });
      }
      continue;
    }

    // 3) Fallback: URL-anchored extraction when cards couldn't be split.
    const haystack = [message.subject, message.snippet, body]
      .filter(Boolean)
      .join('\n');
    const urls = extractJobUrls(haystack, { digest });
    if (urls.length === 0) continue;

    const limit = digest ? MAX_DIGEST_URLS : MAX_SINGLE_URLS;
    for (const url of urls.slice(0, limit)) {
      if (isTrackingOrOpaqueJobUrl(url)) continue;
      if (SKIP_URL_RE.test(url)) continue;

      const externalId = `gmail:${alertJobKey(url)}`;
      if (byExternalId.has(externalId)) continue;

      const fromUrl = extractFieldsFromUrl(url);
      const fromContext = extractFieldsFromContext({
        body: body || haystack,
        url,
        subject: message.subject,
        from: message.from,
      });
      const fields = mergeExtractedFields(fromUrl, fromContext, {
        preferContextTitle: BODY_TITLE_BOARDS.has(
          detectAlertBoard({ url, from: message.from }),
        ),
      });

      let title = fields.title;
      if (
        !title &&
        !digest &&
        isUsableJobTitle(cleanTitle(message.subject)) &&
        !isDigestAggregateTitle(message.subject)
      ) {
        title = cleanTitle(message.subject);
      }

      if (!title || !isUsableJobTitle(title) || isGarbageJobTitle(title)) {
        continue;
      }
      if (isDigestAggregateTitle(title) || isCtaOrChromeText(title)) continue;

      const companyName =
        (fields.companyName && isUsableCompanyName(fields.companyName)
          ? fields.companyName
          : null) || guessCompany(message.from, title || message.subject);

      // Validation gate: must have real apply URL + usable title; reject
      // incomplete "Senior"/chrome cards that would pollute the feed.
      if (!isValidListing({ title, companyName, applyUrl: url })) continue;

      const locationText = fields.locationText;
      const remoteClass = fields.remoteClass;
      const employmentType = fields.employmentType;
      const descriptionText = buildListingDescription({
        title,
        companyName,
        locationText,
        remoteClass,
        employmentType,
        blurb: fields.descriptionBlurb,
        applyUrl: url,
        from: message.from,
        board: fields.board,
      });

      byExternalId.set(externalId, {
        externalId,
        title,
        companyName,
        locationText,
        descriptionText,
        applyUrl: url,
        sourceUrl: url,
        employmentType,
        remoteClass,
        payload: {
          gmailMessageId: message.id,
          from: message.from,
          subject: message.subject,
          internalDate: message.internalDate,
          extractedUrl: url,
          digest,
          invite: true,
          board: fields.board ?? detectAlertBoard({ url, from: message.from, subject: message.subject }),
          alertBoard: detectAlertBoard({
            url,
            from: message.from,
            subject: message.subject,
          }),
          remoteClass,
          parsedVia: 'url_fallback',
          validated: true,
        },
      });
    }
  }

  return [...byExternalId.values()];
}

function isValidListing(input: {
  title: string;
  companyName: string;
  applyUrl: string;
}): boolean {
  if (!input.applyUrl || isTrackingOrOpaqueJobUrl(input.applyUrl)) return false;
  if (!isUsableJobTitle(input.title) || isGarbageJobTitle(input.title)) {
    return false;
  }
  if (isCtaOrChromeText(input.title)) return false;
  if (/^(senior|junior|staff|principal|lead)$/i.test(input.title.trim())) {
    return false;
  }
  return true;
}

function buildListingDescription(input: {
  title: string;
  companyName: string;
  locationText: string | null;
  remoteClass: string | null;
  employmentType: string | null;
  blurb: string | null;
  applyUrl: string;
  from: string;
  board: string | null;
}): string {
  // Keep description tight — never dump the whole invite email.
  const blurb = (input.blurb || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (isCtaOrChromeText(line)) return false;
      if (
        /\b(hi\s+\w+|i'?ve found|ready to interview|open to offers|closed to offers|unsubscribe|manage email)\b/i.test(
          line,
        )
      ) {
        return false;
      }
      return true;
    })
    .slice(0, 4)
    .join('\n');

  return [
    input.title,
    input.companyName !== 'Unknown company'
      ? `Company: ${input.companyName}`
      : null,
    input.locationText ? `Location: ${input.locationText}` : null,
    input.remoteClass ? `Work model: ${input.remoteClass}` : null,
    input.employmentType
      ? `Employment: ${input.employmentType.replace(/_/g, ' ')}`
      : null,
    input.board ? `Board: ${input.board}` : null,
    blurb || null,
    `Apply: ${input.applyUrl}`,
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 2500);
}

function isJobInviteOrAlertMessage(message: GmailDiscoveryMessage): boolean {
  const subject = message.subject || '';
  const from = message.from || '';
  const snippet = message.snippet || '';

  if (
    /\b(unsubscribe|manage (your )?email preferences|email preferences)\b/i.test(
      subject,
    )
  ) {
    return false;
  }

  const inviteSubject =
    /\b(job alert|jobs? for you|new jobs?|recommended jobs?|job matches?|jobs? you may like|of the week|jobtogether|invit(e|ation)|you('re| are) invited|new role|open role|hiring|applied|wellfound|angellist|otta|greenhouse|ashby|lever|naukri|instahyre|linkedin|indeed)\b/i.test(
      subject,
    );
  const inviteFrom =
    /(linkedin\.com|linkedinemail\.com|indeedemail\.com|indeed\.com|naukri\.com|instahyre\.com|glassdoor\.com|greenhouse-mail\.io|ashbyhq\.com|otta\.com|wellfound\.com|angel\.co|jobtogether\.com|lever\.co|builtin\.com|weworkremotely\.com|remoteok\.com|notifier@)/i.test(
      from,
    );
  const inviteSnippet =
    /\b(job alert|view job|apply|new role|hiring for|invited you|open role|i'?ve found \d+ new jobs)\b/i.test(
      snippet,
    );

  return inviteSubject || inviteFrom || inviteSnippet;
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
    if (!jobish && !options.digest) continue;
    if (!jobish && options.digest && !looksLikeJobLanding(url)) continue;
    const key = alertJobKey(url);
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
    if (
      /(login|signup|about|blog|pricing|help|unsubscribe|preferenc)/i.test(path)
    ) {
      return false;
    }
    if (isTrackingOrOpaqueJobUrl(url)) return false;
    return path.split('/').filter(Boolean).length >= 1;
  } catch {
    return false;
  }
}

function sanitizeUrl(raw: string): string | null {
  const value = raw.replace(/[),.;]+$/g, '');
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
      'from',
    ];
    for (const key of drop) url.searchParams.delete(key);
    return url.toString().replace(TRACKING_STRIP_RE, '');
  } catch {
    return null;
  }
}


function guessCompany(from: string, subject: string): string {
  const atMatch = subject.match(/\bat\s+([A-Z][\w .&'-]{1,60})/);
  if (atMatch?.[1]) {
    const name = atMatch[1]
      .replace(/\s+and\s+\d+\s+more\s+jobs?\b.*$/i, '')
      .replace(/\s+[-–—|].*$/, '')
      .trim();
    if (isUsableCompanyName(name) && !isDigestAggregateTitle(name)) {
      return name;
    }
  }

  const angle = from.match(/<([^>]+)>/);
  const email = (angle?.[1] || from).trim();
  const domain = email.includes('@') ? email.split('@')[1] : '';
  if (domain) {
    const root = domain.split('.')[0];
    if (root) {
      const candidate = root.charAt(0).toUpperCase() + root.slice(1);
      if (isUsableCompanyName(candidate)) return candidate;
    }
  }
  return 'Unknown company';
}

function cleanTitle(subject: string): string {
  return subject
    .replace(/^(re:|fwd:)\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}
