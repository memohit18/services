import { parseAlertJobRef, type AlertJobRef } from './gmail-alerts.boards';
import type { ParsedJobCard } from './gmail-alerts.cards';
import {
  inferEmploymentType,
  inferRemoteClass,
  normalizeLocationHint,
} from './gmail-alerts.extract';
import {
  isCtaOrChromeText,
  isGarbageJobTitle,
  isUsableCompanyName,
  isUsableJobTitle,
} from './gmail-alerts.quality';

/**
 * Board-specific parsing for LinkedIn / Naukri / Indeed / Instahyre alerts.
 *
 * These emails list jobs as small text blocks around a job link. After
 * `extractBodyText` flattens them, one of two layouts appears:
 *
 *   text-first (plain-text parts):   url-first (HTML anchors):
 *     Senior Backend Engineer          https://…/jobs/view/123   (logo link)
 *     Acme Corp                        Senior Backend Engineer
 *     Bengaluru (Remote)               https://…/jobs/view/123
 *     https://…/jobs/view/123          Acme Corp · Bengaluru (Remote)
 *
 * A third, "label" layout mixes them (HTML anchors): the link label right
 * before the URL is the title and the company/location follow it.
 *
 * We try all three assignments of text to links and keep the one that yields
 * the most complete jobs. The URL slug is never used as the title here —
 * Naukri/Instahyre slugs mix in company, city and experience.
 */

const URL_RE = /https?:\/\/[^\s<>"')\]]+/i;

const LOCATION_WORDS =
  'remote|hybrid|on[\\s-]?site|work from home|wfh|india|in|bengaluru|bangalore|hyderabad|pune|mumbai|navi mumbai|delhi|new delhi|ncr|delhi ncr|gurugram|gurgaon|noida|chennai|kolkata|ahmedabad|kochi|jaipur|chandigarh|indore|coimbatore|mysore|mysuru|nagpur|surat|vadodara|lucknow|bhubaneswar|thiruvananthapuram|trivandrum|visakhapatnam|karnataka|maharashtra|telangana|tamil nadu|haryana|uttar pradesh|kerala|gujarat|west bengal|rajasthan|punjab|odisha|madhya pradesh|andhra pradesh|goa|anywhere|worldwide|apac|asia';
const LOCATION_RE = new RegExp(`\\b(${LOCATION_WORDS})\\b`, 'i');
const LOCATION_RE_G = new RegExp(`\\b(${LOCATION_WORDS})\\b`, 'gi');

const SALARY_RE =
  /(₹|\brs\.?\s*\d|\binr\b|\blpa\b|\blacs?\b|\bper (annum|year|month)\b|\ba (year|month)\b|\bnot disclosed\b)/i;

const EXPERIENCE_RE =
  /\b\d+\s*(?:-|to)\s*\d+\s*(?:yrs?|years?)\b|\b\d+\+?\s*(?:yrs?|years?)\b/i;

/** Alert chrome lines that sit inside job blocks but are never fields. */
const BLOCK_NOISE_RE =
  /^(easily apply|easy apply|actively (recruiting|hiring)|be an early applicant|promoted|new|urgently hiring|responsive employer|hiring multiple candidates|apply with (your )?(resume|profile)|apply on company (site|website)|view (job|jobs|all jobs|similar jobs|details)|see (all|more) jobs|job alert.*|your job alert.*|\d+\s+(applicants?|connections?|alumni).*|\d+\s+(company )?alumni.*|posted .*ago|\d+\s*(d|h|days?|hours?|weeks?)\s+ago|just posted|today|reviewed by .*|top applicant|in your network|skills?:.*|key ?skills?:.*|\d+(\.\d+)?\s*★?\s*\d*\s*reviews?|\d(\.\d)?)$/i;

const INTRO_RE =
  /\b(hi|hello|dear)\s+\w+|\bjobs? (that )?match|\bbased on your (profile|search|preferences)|\byour (job )?alert\b|\bnew jobs? (for|matching)\b|\brecommended for you\b|\bjobs? you may be interested\b|\byou are receiving\b|\bthis email was (intended|sent)\b|\bunsubscribe\b|\bmanage alerts?\b|\b\d+\s+new jobs?\b/i;

type Line = { kind: 'url'; ref: AlertJobRef } | { kind: 'text'; text: string };

type BlockFields = {
  title: string;
  companyName: string | null;
  locationText: string | null;
  salaryText: string | null;
  experienceText: string | null;
  context: string;
};

export function parseBoardAlertCards(input: {
  subject: string;
  from: string;
  bodyText: string;
}): ParsedJobCard[] {
  const lines = toLines(input.bodyText);
  const order: string[] = [];
  const refs = new Map<string, AlertJobRef>();
  for (const line of lines) {
    if (line.kind !== 'url') continue;
    if (!refs.has(line.ref.key)) {
      refs.set(line.ref.key, line.ref);
      order.push(line.ref.key);
    }
  }
  if (order.length === 0) return [];

  const parseAll = (mode: BlockMode) => {
    const blocks = assignBlocks(lines, mode);
    return order.map((key) =>
      parseBlock(blocks.get(key) ?? [], refs.get(key)!.board),
    );
  };
  // Ties keep the earlier layout (plain-text "before" is the most common).
  const fields = (['before', 'label', 'after'] as const)
    .map(parseAll)
    .reduce((best, next) => (score(next) > score(best) ? next : best));

  // Single-job emails (Instahyre "Job | X at Y (Loc)", Indeed "X @ Y"):
  // the subject is the most reliable title/company; the body adds the rest.
  if (order.length === 1) {
    const subject = fromSubject(input.subject);
    if (subject) {
      const body = fields[0];
      fields[0] = {
        ...subject,
        locationText: body?.locationText ?? subject.locationText,
        salaryText: body?.salaryText ?? null,
        experienceText: body?.experienceText ?? null,
        context: [subject.context, body?.context].filter(Boolean).join(' | '),
      };
    }
  }

  const cards: ParsedJobCard[] = [];
  order.forEach((key, index) => {
    const ref = refs.get(key)!;
    const field = fields[index];
    if (!field) return;
    cards.push(toCard(ref, field));
  });
  return cards;
}

function toLines(body: string): Line[] {
  const out: Line[] = [];
  for (const raw of (body || '').replace(/\r/g, '').split('\n')) {
    const text = raw
      .replace(/\s+/g, ' ')
      .replace(/^[-•*·|]+\s*/, '')
      .trim();
    if (!text || /^[-=_*·•|]{3,}$/.test(text)) continue;
    const urlMatch = text.match(URL_RE);
    if (urlMatch) {
      const ref = parseAlertJobRef(urlMatch[0].replace(/[),.;]+$/, ''));
      if (ref) {
        // "View job: https://…" — keep any label text before the link.
        const label = text
          .slice(0, urlMatch.index)
          .replace(/[:\-–—]\s*$/, '')
          .trim();
        if (label) out.push({ kind: 'text', text: label });
        out.push({ kind: 'url', ref });
      }
      // Non-job URLs (logos, footers, profile links) carry no fields.
      continue;
    }
    out.push({ kind: 'text', text });
  }
  return out;
}

/**
 * before: text since the previous *different* job link belongs to the next link.
 * after:  text after a link belongs to it until a *different* job link appears.
 * Repeated links of the same job (logo + title anchors) share one block.
 */
type BlockMode = 'before' | 'after' | 'label';

function assignBlocks(lines: Line[], mode: BlockMode): Map<string, string[]> {
  const blocks = new Map<string, string[]>();
  const push = (key: string, texts: string[]) => {
    const list = blocks.get(key) ?? [];
    list.push(...texts);
    blocks.set(key, list);
  };

  if (mode === 'before') {
    let pending: string[] = [];
    for (const line of lines) {
      if (line.kind === 'text') {
        pending.push(line.text);
        continue;
      }
      // Text between two links of the same job belongs to that job.
      push(line.ref.key, pending);
      pending = [];
    }
    // Trailing text after the last link is footer chrome in this layout.
    return blocks;
  }

  if (mode === 'label') {
    const keyAt = (i: number) => {
      const line = lines[i];
      return line?.kind === 'url' ? line.ref.key : null;
    };
    const textAt = (i: number) => {
      const line = lines[i];
      return line?.kind === 'text' ? line.text : null;
    };
    const keys = [
      ...new Set(lines.map((_, i) => keyAt(i)).filter(Boolean)),
    ] as string[];
    for (const key of keys) {
      const occurrences = lines
        .map((_, i) => (keyAt(i) === key ? i : -1))
        .filter((i) => i >= 0);
      // Anchor labels: the text line right before each link to this job.
      const labels = occurrences
        .map((i) => textAt(i - 1))
        .filter((text): text is string => Boolean(text));
      const last = occurrences[occurrences.length - 1];
      let next = last + 1;
      while (
        next < lines.length &&
        (keyAt(next) === null || keyAt(next) === key)
      ) {
        next += 1;
      }
      const after: string[] = [];
      for (let i = last + 1; i < next; i += 1) {
        const text = textAt(i);
        if (text) after.push(text);
      }
      // The line right before the next job's link is that job's label.
      if (
        next < lines.length &&
        textAt(next - 1) !== null &&
        after.length > 0
      ) {
        after.pop();
      }
      push(key, [...labels, ...after]);
    }
    return blocks;
  }

  let current: string | null = null;
  for (const line of lines) {
    if (line.kind === 'url') {
      current = line.ref.key;
      if (!blocks.has(current)) blocks.set(current, []);
      continue;
    }
    if (current) push(current, [line.text]);
  }
  return blocks;
}

function parseBlock(
  rawTexts: string[],
  board: AlertJobRef['board'],
): BlockFields | null {
  const texts = rawTexts
    .map((text) => text.trim())
    .filter(
      (text) =>
        text.length >= 2 &&
        text.length <= 160 &&
        !BLOCK_NOISE_RE.test(text) &&
        !isCtaOrChromeText(text) &&
        !INTRO_RE.test(text),
    );
  if (texts.length === 0) return null;

  // Title: first line that reads like a role (not location / pay / experience).
  // Naukri recruiter invites: "Hiring for <Company>" / "Posted by <Recruiter>".
  let companyHint: string | null = null;
  const fieldTexts = texts.filter((text) => {
    const hiringFor = text.match(/^hiring for\s+(.{2,80})$/i);
    if (hiringFor) {
      const name = hiringFor[1].trim();
      if (!companyHint && isUsableCompanyName(name)) companyHint = name;
      return false;
    }
    return !/^posted by\s+/i.test(text);
  });

  const titleIdx = fieldTexts.findIndex((text) => isTitleCandidate(text));
  if (titleIdx < 0) return null;

  let title = fieldTexts[titleIdx];
  let companyName: string | null = companyHint;
  let locationText: string | null = null;

  // "Backend Engineer at Zeta" (Instahyre, some LinkedIn subjects)
  const at = title.match(/^(.{3,100}?)\s+(?:at|@)\s+([^|·,]{2,60})$/i);
  if (at && isUsableJobTitle(at[1].trim())) {
    title = at[1].trim();
    if (isUsableCompanyName(at[2].trim())) companyName = at[2].trim();
  }

  const rest = fieldTexts.slice(titleIdx + 1, titleIdx + 7);
  let salaryText: string | null = null;
  let experienceText: string | null = null;

  for (const text of rest) {
    // Meta lines: "3-6 Yrs | Not disclosed | Bengaluru, Remote" / "Bangalore · 3-7 years"
    if (SALARY_RE.test(text) || EXPERIENCE_RE.test(text)) {
      for (const piece of text.split(/\s*[|·•]\s*/)) {
        if (!salaryText && SALARY_RE.test(piece)) salaryText = piece;
        else if (!experienceText && EXPERIENCE_RE.test(piece)) {
          experienceText = piece.match(EXPERIENCE_RE)?.[0] ?? null;
        } else if (!locationText && isLocationLine(piece)) locationText = piece;
      }
      continue;
    }

    if (!companyName) {
      const split = splitCompanyAndLocation(text, board);
      if (split.company && !isTitleCandidate(split.company, { strict: true })) {
        companyName = split.company;
        if (!locationText && split.location) locationText = split.location;
        continue;
      }
    }

    if (!locationText && isLocationLine(text)) {
      locationText = text;
      continue;
    }
  }

  return {
    title,
    companyName,
    locationText: normalizeLocationHint(locationText),
    salaryText,
    experienceText,
    context: fieldTexts.slice(titleIdx, titleIdx + 7).join(' | '),
  };
}

function isTitleCandidate(
  text: string,
  options: { strict?: boolean } = {},
): boolean {
  if (URL_RE.test(text)) return false;
  if (isLocationLine(text) && !/\b(at|@)\s+\S/.test(text)) return false;
  if (SALARY_RE.test(text) || EXPERIENCE_RE.test(text)) return false;
  if (!isUsableJobTitle(text) || isGarbageJobTitle(text)) return false;
  if (options.strict) {
    // Company names like "Acme Technologies" pass isUsableJobTitle; only treat
    // them as titles when they contain an actual role word.
    return /\b(engineer|developer|designer|manager|analyst|scientist|lead|architect|consultant|specialist|intern|devops|sre|programmer|administrator|tester|qa)\b/i.test(
      text,
    );
  }
  return true;
}

/** Short, comma-separated text that mentions at least one known place. */
function looksLikePlace(text: string): boolean {
  if (!LOCATION_RE.test(text)) return false;
  if (/\d|₹|\$/.test(text)) return false;
  if (isTitleCandidate(text, { strict: true })) return false;
  return text.split(/\s+/).length <= 6;
}

/** Only place words ("Pune, Maharashtra", "India (Remote)") — not "Globex India". */
function isLocationLine(text: string): boolean {
  if (!LOCATION_RE.test(text)) return false;
  if (text.split(/\s+/).length > 8) return false;
  const leftover = text
    .replace(LOCATION_RE_G, '')
    .replace(/[\s,()/&+-]+|\b(and|or|only|based|city|area|region)\b/gi, '');
  return leftover.length < 3;
}

/**
 * Company lines per board:
 *   LinkedIn:  "Acme Corp · Bengaluru, Karnataka, India (Remote)"
 *   Indeed:    "Acme Labs - Bengaluru, Karnataka" / "Acme Labs - Remote"
 *   Naukri:    "Acme Technologies"  (+ "4.1 ★ 120 Reviews" noise)
 *   Instahyre: "Zeta · Bangalore"
 */
function splitCompanyAndLocation(
  text: string,
  board: AlertJobRef['board'],
): { company: string | null; location: string | null } {
  if (isLocationLine(text) && !/[·•|]/.test(text) && !/\s[-–—]\s/.test(text)) {
    return { company: null, location: null };
  }

  const separators =
    board === 'indeed' ? /\s+[-–—]\s+|\s*[·•|]\s*/ : /\s*[·•|]\s*|\s+[-–—]\s+/;
  const parts = text
    .split(separators)
    .map((part) => part.trim())
    .filter(Boolean);
  const company = cleanCompany(parts[0] ?? '');
  // After the company separator a looser check is safe: "Pune District,
  // Maharashtra" / "Indiranagar, Bengaluru, Karnataka" are places.
  const location =
    parts
      .slice(1)
      .find((part) => isLocationLine(part) || looksLikePlace(part)) ?? null;

  if (!company || !isUsableCompanyName(company)) {
    return { company: null, location };
  }
  if (isLocationLine(company) || SALARY_RE.test(company)) {
    return { company: null, location };
  }
  return { company, location };
}

function cleanCompany(value: string): string {
  return value
    .replace(/\s*\d(\.\d)?\s*★.*$/, '')
    .replace(/\s*\(\d+(\.\d+)?\s*reviews?\)$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function score(fields: Array<BlockFields | null>): number {
  return fields.reduce((sum, field) => {
    if (!field) return sum;
    let points = 2;
    if (field.companyName) points += 1;
    if (field.locationText) points += 1;
    return sum + points;
  }, 0);
}

/**
 * Single-job subjects:
 *   Instahyre: "Job | ML Engineer at Codefeast (Work From Home)"
 *   Indeed:    "Senior Full Stack Developer @ Moyo Innovations"
 *   Generic:   "Senior Platform Engineer at Notion"
 * Digest subjects ("X at Y and 19 more new jobs") are rejected.
 */
function fromSubject(subject: string): BlockFields | null {
  const clean = (subject || '')
    .replace(/^(re:|fwd:)\s*/gi, '')
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/^job\s*\|\s*/i, '')
    .trim();
  if (/\b(and\s+)?\d+\s+more\b/i.test(clean)) return null;

  const match = clean.match(
    /^(.{3,100}?)\s+(?:at|@)\s+([^|·,–—(]{2,60}?)\s*(?:\(([^)]{2,60})\))?\s*(?:[-–—|].*)?$/i,
  );
  if (!match || !isUsableJobTitle(match[1].trim())) return null;
  const company = match[2].trim();
  const location = match[3]?.trim() ?? null;
  return {
    title: match[1].trim(),
    companyName: isUsableCompanyName(company) ? company : null,
    locationText: location && isLocationLine(location) ? location : null,
    salaryText: null,
    experienceText: null,
    context: clean,
  };
}

function toCard(ref: AlertJobRef, field: BlockFields): ParsedJobCard {
  const companyName = field.companyName ?? 'Unknown company';
  const remoteClass = inferRemoteClass(field.locationText, field.context);
  const employmentType = inferEmploymentType(field.context);
  const descriptionText = [
    field.title,
    field.companyName ? `Company: ${field.companyName}` : null,
    field.locationText ? `Location: ${field.locationText}` : null,
    field.salaryText ? `Compensation: ${field.salaryText}` : null,
    field.experienceText ? `Experience: ${field.experienceText}` : null,
    remoteClass ? `Work model: ${remoteClass}` : null,
    employmentType ? `Employment: ${employmentType.replace(/_/g, ' ')}` : null,
    `Board: ${ref.board}`,
    `Apply: ${ref.canonicalUrl}`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    title: field.title.slice(0, 180),
    companyName,
    locationText: field.locationText,
    employmentType,
    remoteClass,
    descriptionText,
    applyUrl: ref.canonicalUrl,
    sourceUrl: ref.canonicalUrl,
    salaryText: field.salaryText,
    board: ref.board,
  };
}
