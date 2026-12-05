import {
  isCtaOrChromeText,
  isGarbageJobTitle,
  isUsableCompanyName,
  isUsableJobTitle,
  titleFromJobSlug,
} from './gmail-alerts.quality';

export type ExtractedJobFields = {
  title: string | null;
  companyName: string | null;
  locationText: string | null;
  employmentType: string | null;
  remoteClass: 'remote' | 'hybrid' | 'onsite' | null;
  descriptionBlurb: string | null;
  board: string | null;
};

type BoardRule = {
  key: string;
  hostRe: RegExp;
  /** Path segments → title (slug boards). */
  titleFromPath?: (segments: string[]) => string | null;
  /** Path segments → company (ATS hosts like greenhouse/lever). */
  companyFromPath?: (segments: string[]) => string | null;
};

const BOARD_RULES: BoardRule[] = [
  {
    key: 'wellfound',
    hostRe: /(^|\.)wellfound\.com$/i,
    titleFromPath: (segments) => {
      const slug =
        segments.find((s) => /^\d{3,}[-_].+/.test(s)) ||
        segments[segments.length - 1];
      return slug ? titleFromJobSlug(slug) : null;
    },
  },
  {
    key: 'angel',
    hostRe: /(^|\.)angel\.co$/i,
    titleFromPath: (segments) => {
      const slug =
        segments.find((s) => /^\d{3,}[-_].+/.test(s)) ||
        segments[segments.length - 1];
      return slug ? titleFromJobSlug(slug) : null;
    },
  },
  {
    key: 'linkedin',
    hostRe: /(^|\.)linkedin\.com$/i,
    // /jobs/view/123456 — title must come from email body/subject
  },
  {
    key: 'indeed',
    hostRe: /(^|\.)indeed\.com$/i,
    titleFromPath: (segments) => {
      const view = segments.findIndex((s) => s.toLowerCase() === 'viewjob');
      // rarely has slug; try last non-id segment
      for (let i = segments.length - 1; i >= 0; i -= 1) {
        if (/^\d+$/.test(segments[i])) continue;
        if (['viewjob', 'jobs', 'rc', 'jk'].includes(segments[i].toLowerCase())) {
          continue;
        }
        const titled = titleFromJobSlug(segments[i]);
        if (titled) return titled;
      }
      return view >= 0 ? null : null;
    },
  },
  {
    key: 'greenhouse',
    hostRe: /(greenhouse\.io|boards\.[a-z0-9-]+\.[a-z]+)$/i,
    companyFromPath: (segments) => companyFromAtsPath(segments),
    titleFromPath: (segments) => {
      const last = segments[segments.length - 1];
      if (last && !/^\d+$/.test(last)) return titleFromJobSlug(last);
      return null;
    },
  },
  {
    key: 'lever',
    hostRe: /(^|\.)lever\.co$/i,
    companyFromPath: (segments) => {
      // jobs.lever.co/{company}/{id}
      return usableCompanyFromSegment(segments[0]);
    },
    titleFromPath: (segments) => {
      const last = segments[segments.length - 1];
      if (last && !/^[0-9a-f-]{8,}$/i.test(last)) return titleFromJobSlug(last);
      return null;
    },
  },
  {
    key: 'ashby',
    hostRe: /(^|\.)ashbyhq\.com$/i,
    companyFromPath: (segments) => usableCompanyFromSegment(segments[0]),
    titleFromPath: (segments) => {
      const last = segments[segments.length - 1];
      if (last && last.length > 8 && !/^[0-9a-f-]{8,}$/i.test(last)) {
        return titleFromJobSlug(last);
      }
      return null;
    },
  },
  {
    key: 'otta',
    hostRe: /(^|\.)otta\.com$/i,
    titleFromPath: (segments) => {
      const slug = segments.find((s) => /[a-z].*[-_].*[a-z]/i.test(s));
      return slug ? titleFromJobSlug(slug) : null;
    },
  },
  {
    key: 'builtin',
    hostRe: /(^|\.)builtin\.com$/i,
    titleFromPath: (segments) => {
      const job = segments.find((s) => /job/i.test(s))
        ? segments[segments.length - 1]
        : segments[segments.length - 1];
      return job ? titleFromJobSlug(job) : null;
    },
  },
  {
    key: 'weworkremotely',
    hostRe: /(^|\.)weworkremotely\.com$/i,
    titleFromPath: (segments) => {
      const last = segments[segments.length - 1];
      return last ? titleFromJobSlug(last) : null;
    },
  },
  {
    key: 'remoteok',
    hostRe: /(^|\.)remoteok\.com$/i,
    titleFromPath: (segments) => {
      const last = segments[segments.length - 1];
      return last ? titleFromJobSlug(last) : null;
    },
  },
  {
    key: 'jobtogether',
    hostRe: /(^|\.)jobtogether\.com$/i,
    titleFromPath: (segments) => {
      const last = segments[segments.length - 1];
      return last ? titleFromJobSlug(last) : null;
    },
  },
  {
    key: 'generic-jobs',
    hostRe: /./,
    titleFromPath: (segments) => {
      // Any /jobs/{slug} or /job/{slug} pattern
      for (let i = 0; i < segments.length - 1; i += 1) {
        if (!/^jobs?$/i.test(segments[i])) continue;
        const next = segments[i + 1];
        if (!next || /^\d+$/.test(next)) continue;
        const titled = titleFromJobSlug(next);
        if (titled) return titled;
      }
      return null;
    },
    companyFromPath: (segments) => {
      for (let i = 0; i < segments.length - 1; i += 1) {
        if (!/^jobs?$/i.test(segments[i])) continue;
        if (i > 0) return usableCompanyFromSegment(segments[i - 1]);
      }
      return null;
    },
  },
];

export function extractFieldsFromUrl(url: string): ExtractedJobFields {
  const empty: ExtractedJobFields = {
    title: null,
    companyName: null,
    locationText: null,
    employmentType: null,
    remoteClass: null,
    descriptionBlurb: null,
    board: null,
  };
  try {
    const parsed = new URL(url);
    const host = parsed.host.replace(/^www\./i, '');
    const segments = parsed.pathname.split('/').filter(Boolean);
    const rule =
      BOARD_RULES.find(
        (item) => item.key !== 'generic-jobs' && item.hostRe.test(host),
      ) || BOARD_RULES.find((item) => item.key === 'generic-jobs')!;

    const title = rule.titleFromPath?.(segments) ?? null;
    const companyName = rule.companyFromPath?.(segments) ?? null;

    // Query params sometimes carry role names
    const qTitle =
      parsed.searchParams.get('title') ||
      parsed.searchParams.get('job_title') ||
      parsed.searchParams.get('position');
    const fromQuery = qTitle ? titleFromJobSlug(qTitle) : null;

    return {
      title: title || fromQuery,
      companyName,
      locationText: null,
      employmentType: null,
      remoteClass: host.includes('remote') ? 'remote' : null,
      descriptionBlurb: null,
      board: rule.key === 'generic-jobs' ? host : rule.key,
    };
  } catch {
    return empty;
  }
}

export function extractFieldsFromContext(input: {
  body: string;
  url: string;
  subject: string;
  from: string;
}): Omit<ExtractedJobFields, 'board'> {
  const idx = input.body.indexOf(input.url);
  const windowStart = Math.max(0, (idx >= 0 ? idx : 0) - 420);
  const windowEnd =
    idx >= 0
      ? Math.min(input.body.length, idx + input.url.length + 220)
      : Math.min(input.body.length, 420);
  const window = input.body.slice(windowStart, windowEnd);
  const nearby = window.replace(/\s+/g, ' ').trim();
  const lines = window
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  let title: string | null = null;
  let companyName: string | null = null;

  const atMatch = nearby.match(
    /([A-Z][^|\n]{2,90}?)\s+at\s+([A-Z][\w .&'-]{1,60})(?=\s*(?:[-–—|,·]|remote|hybrid|on[\s-]?site|full|part|contract|·|$))/i,
  );
  if (atMatch && isUsableJobTitle(cleanText(atMatch[1]))) {
    title = cleanText(atMatch[1]);
    if (isUsableCompanyName(atMatch[2])) companyName = atMatch[2].trim();
  }

  if (!title) {
    const pipeMatch = nearby.match(
      /([A-Z][^|\n]{2,90}?)\s*[|\-–—·]\s*([A-Z][\w .&'-]{1,60})\s*$/,
    );
    if (
      pipeMatch &&
      isUsableJobTitle(cleanText(pipeMatch[1])) &&
      !isCtaOrChromeText(pipeMatch[1])
    ) {
      title = cleanText(pipeMatch[1]);
      if (isUsableCompanyName(pipeMatch[2])) companyName = pipeMatch[2].trim();
    }
  }

  if (!title) {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (/^https?:\/\//i.test(line)) continue;
      if (isCtaOrChromeText(line) || isGarbageJobTitle(line)) continue;
      if (!isUsableJobTitle(line)) continue;
      if (line.length < 4 || line.length > 120) continue;
      if (
        /^(view|apply|remote|full.?time|part.?time|contract|location|company|salary)\b/i.test(
          line,
        )
      ) {
        continue;
      }
      title = cleanText(line);
      break;
    }
  }

  // Subject patterns: "Role at Company" / "Company is hiring a Role"
  if (!title) {
    const subjectAt = input.subject.match(
      /^(.+?)\s+at\s+([A-Z][\w .&'-]{1,60})\s*$/i,
    );
    if (subjectAt && isUsableJobTitle(cleanText(subjectAt[1]))) {
      // Keep "Role at Company" as the title when that's the whole subject.
      title = cleanText(input.subject);
      if (!companyName && isUsableCompanyName(subjectAt[2])) {
        companyName = subjectAt[2].trim();
      }
    }
  }
  if (!title) {
    const hiring = input.subject.match(
      /\b(?:hiring|looking for|role[:\s]+)\s+(.+)$/i,
    );
    if (hiring && isUsableJobTitle(cleanText(hiring[1]))) {
      title = cleanText(hiring[1]);
    }
  }

  const locationText = extractLocationHint(nearby, input.subject);
  const employmentType = inferEmploymentType(nearby);
  const remoteClass = inferRemoteClass(locationText, nearby);
  const descriptionBlurb = buildDescriptionBlurb(lines, input.url);

  return {
    title: title && isUsableJobTitle(title) ? title : null,
    companyName:
      companyName && isUsableCompanyName(companyName) ? companyName : null,
    locationText,
    employmentType,
    remoteClass,
    descriptionBlurb,
  };
}

export function mergeExtractedFields(
  fromUrl: ExtractedJobFields,
  fromContext: Omit<ExtractedJobFields, 'board'>,
  options?: { preferContextTitle?: boolean },
): ExtractedJobFields {
  // Prefer URL slug titles (stable across boards) over nearby CTA-ish lines —
  // except on boards whose slugs mix in company/city/experience (Naukri etc.).
  const title = pickBestTitle(
    fromUrl.title,
    fromContext.title,
    options?.preferContextTitle ?? false,
  );
  const companyName =
    (fromContext.companyName && isUsableCompanyName(fromContext.companyName)
      ? fromContext.companyName
      : null) ||
    (fromUrl.companyName && isUsableCompanyName(fromUrl.companyName)
      ? fromUrl.companyName
      : null);

  const locationText =
    normalizeLocationHint(fromContext.locationText) ||
    normalizeLocationHint(fromUrl.locationText);

  const remoteClass =
    fromContext.remoteClass ||
    fromUrl.remoteClass ||
    inferRemoteClass(locationText, fromContext.descriptionBlurb);

  return {
    title,
    companyName,
    locationText,
    employmentType: fromContext.employmentType || fromUrl.employmentType,
    remoteClass,
    descriptionBlurb: fromContext.descriptionBlurb || fromUrl.descriptionBlurb,
    board: fromUrl.board,
  };
}

export function inferRemoteClass(
  locationText?: string | null,
  description?: string | null,
): 'remote' | 'hybrid' | 'onsite' | null {
  const haystack = `${locationText ?? ''}\n${description ?? ''}`.toLowerCase();
  if (!haystack.trim()) return null;
  if (/\bhybrid\b/.test(haystack)) return 'hybrid';
  // Wellfound-style "Onsite or remote" is flexible — treat as remote-capable.
  if (
    /\bon[\s-]?site\s+or\s+remote\b|\bremote\s+or\s+on[\s-]?site\b|\bremote\s*\/\s*on[\s-]?site\b/.test(
      haystack,
    )
  ) {
    return 'remote';
  }
  if (
    /\bremote\b|\bwfh\b|\bwork from (home|anywhere)\b|\bdistributed\b|\bremote only\b/.test(
      haystack,
    )
  ) {
    return 'remote';
  }
  if (/\bon[\s-]?site\b|\bin[\s-]?office\b|\bin office\b/.test(haystack)) {
    return 'onsite';
  }
  return null;
}

export function inferEmploymentType(
  text: string | null | undefined,
): string | null {
  const haystack = (text || '').toLowerCase();
  if (/\bfull[-\s]?time\b|\bfte\b/.test(haystack)) return 'full_time';
  if (/\bpart[-\s]?time\b/.test(haystack)) return 'part_time';
  if (/\bcontract\b|\bfreelance\b|\bcontractor\b/.test(haystack)) {
    return 'contract';
  }
  if (/\bintern(ship)?\b/.test(haystack)) return 'internship';
  return null;
}

function pickBestTitle(
  urlTitle: string | null,
  contextTitle: string | null,
  preferContext: boolean,
): string | null {
  const urlOk = urlTitle && isUsableJobTitle(urlTitle) ? urlTitle : null;
  const ctxOk =
    contextTitle &&
    isUsableJobTitle(contextTitle) &&
    !isCtaOrChromeText(contextTitle)
      ? contextTitle
      : null;
  if (preferContext && ctxOk) return ctxOk;
  if (urlOk && ctxOk) {
    // Prefer the longer, more specific role string when both are valid.
    return ctxOk.length > urlOk.length + 4 ? ctxOk : urlOk;
  }
  return urlOk || ctxOk;
}

function companyFromAtsPath(segments: string[]): string | null {
  const jobsIdx = segments.findIndex((s) => /^jobs?$/i.test(s));
  if (jobsIdx > 0) return usableCompanyFromSegment(segments[jobsIdx - 1]);
  if (segments[0] && !/^jobs?$/i.test(segments[0])) {
    return usableCompanyFromSegment(segments[0]);
  }
  return null;
}

function usableCompanyFromSegment(segment?: string): string | null {
  if (!segment) return null;
  const name = segment
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return isUsableCompanyName(name) ? name : null;
}

function extractLocationHint(
  nearby: string,
  subject: string,
): string | null {
  const haystack = `${subject}\n${nearby}`.slice(0, 2000);
  const patterns = [
    /\bremote[\s/_-]*\(?\s*(usa?|u\.s\.?a?|united states|india|canada|uk|europe|eu|worldwide|anywhere)\s*\)?/i,
    /\b\(?(usa?|u\.s\.?a?|united states|india|canada|uk)\)?[\s/_-]*remote\b/i,
    /\b(work from anywhere|worldwide remote|remote worldwide|fully remote)\b/i,
    /\bhybrid\b(?:\s*[-–—:]\s*|\s+)([A-Za-z ,]{2,40})?/i,
    /\bon[\s-]?site\b(?:\s*[-–—:]\s*|\s+)([A-Za-z ,]{2,40})?/i,
    /\blocation\s*[:\-]\s*([^\n|,;]{3,60})/i,
    /\b(bengaluru|bangalore|hyderabad|pune|mumbai|delhi|gurugram|gurgaon|chennai|noida|san francisco|new york|seattle|london|berlin|toronto|singapore)\b/i,
  ];
  for (const pattern of patterns) {
    const match = haystack.match(pattern);
    if (match?.[0]) return normalizeLocationHint(match[0]);
  }
  return null;
}

export function normalizeLocationHint(value: string | null | undefined): string | null {
  if (!value) return null;
  let loc = value.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (/\([^)]+$/.test(loc)) loc = `${loc})`;
  return loc;
}

function buildDescriptionBlurb(lines: string[], url: string): string | null {
  const useful = lines
    .filter((line) => {
      if (!line || line === url) return false;
      if (/^https?:\/\//i.test(line)) return false;
      if (isCtaOrChromeText(line)) return false;
      if (line.length < 8 || line.length > 280) return false;
      return true;
    })
    .slice(0, 6);
  if (useful.length === 0) return null;
  return useful.join('\n').slice(0, 1500);
}

function cleanText(value: string): string {
  return value
    .replace(/^(re:|fwd:)\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}
