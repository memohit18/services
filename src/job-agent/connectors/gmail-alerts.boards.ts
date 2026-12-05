import { gunzipSync } from 'zlib';

/** Detect which job board an alert URL / from-header belongs to. */

export type AlertBoardKey =
  | 'linkedin'
  | 'naukri'
  | 'indeed'
  | 'instahyre'
  | 'wellfound'
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'other';

const BOARD_RULES: Array<{ key: AlertBoardKey; pattern: RegExp }> = [
  { key: 'linkedin', pattern: /linkedin\.com|linkedinemail\.com/i },
  { key: 'naukri', pattern: /naukri\.com|infoedge/i },
  { key: 'indeed', pattern: /indeed\.com|indeedemail\.com/i },
  { key: 'instahyre', pattern: /instahyre\.com/i },
  { key: 'wellfound', pattern: /wellfound\.com|angel\.co/i },
  { key: 'greenhouse', pattern: /greenhouse\.io|greenhouse-mail/i },
  { key: 'lever', pattern: /lever\.co/i },
  { key: 'ashby', pattern: /ashbyhq\.com/i },
];

export function detectAlertBoard(input: {
  url?: string | null;
  from?: string | null;
  subject?: string | null;
}): AlertBoardKey {
  const haystack = `${input.url ?? ''} ${input.from ?? ''} ${input.subject ?? ''}`;
  for (const rule of BOARD_RULES) {
    if (rule.pattern.test(haystack)) return rule.key;
  }
  return 'other';
}

/** Hosts we treat as job-detail links in alert emails (Phase 3 India boards). */
export const PHASE3_JOB_HOST_RE =
  /(linkedin\.com\/jobs|naukri\.com\/job|instahyre\.com\/job|indeed\.com\/viewjob|indeed\.com\/rc\/clk|indeed\.com\/pagead|glassdoor\.com|lever\.co|greenhouse\.io|ashbyhq\.com|otta\.com|wellfound\.com|angel\.co|jobtogether\.com|hirist\.tech|dice\.com|builtin\.com|weworkremotely\.com|remoteok\.com|boards\.|careers\.|jobs\.|apply\.)/i;

/** Boards whose URL slugs are unreliable titles — the email body title wins. */
export const BODY_TITLE_BOARDS: ReadonlySet<AlertBoardKey> = new Set([
  'linkedin',
  'naukri',
  'indeed',
  'instahyre',
]);

export type AlertJobRef = {
  board: 'linkedin' | 'naukri' | 'indeed' | 'instahyre';
  jobId: string;
  /** Stable dedupe key, e.g. `linkedin:3912345678` or `indeed:abc123`. */
  key: string;
  /** Tracking-free detail URL we store as the apply/source URL. */
  canonicalUrl: string;
};

/**
 * Pull the board's own job id out of an alert link so that tracking variants
 * (`/comm/jobs/view`, `/rc/clk?jk=`, `?src=jobAlert`) collapse to one job.
 */
export function parseAlertJobRef(rawUrl: string): AlertJobRef | null {
  let url: URL;
  try {
    url = new URL(unwrapAlertRedirect(rawUrl));
  } catch {
    return null;
  }
  const host = url.host.toLowerCase();
  const path = url.pathname;

  if (/(^|\.)linkedin\.com$/.test(host)) {
    const id =
      path.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/i)?.[1] ||
      url.searchParams.get('currentJobId') ||
      null;
    if (!id || !/^\d{6,}$/.test(id)) return null;
    return {
      board: 'linkedin',
      jobId: id,
      key: `linkedin:${id}`,
      canonicalUrl: `https://www.linkedin.com/jobs/view/${id}`,
    };
  }

  if (/(^|\.)indeed\.com$/.test(host)) {
    const jk = url.searchParams.get('jk') || url.searchParams.get('vjk');
    if (!jk || !/^[a-z0-9]{8,32}$/i.test(jk)) return null;
    // Keep the country host (in.indeed.com); tracker subdomains go to www.
    const viewHost = /^(click|engage|cts|clk|t|email)\./.test(host)
      ? 'www.indeed.com'
      : host;
    return {
      board: 'indeed',
      jobId: jk.toLowerCase(),
      key: `indeed:${jk.toLowerCase()}`,
      canonicalUrl: `https://${viewHost}/viewjob?jk=${jk}`,
    };
  }

  if (/(^|\.)naukri\.com$/.test(host) && /applyBroadcastMail/i.test(path)) {
    // Recruiter invite ("Job invite from recruiter") — apply link carries the
    // mail-job id; there is no public job-listings URL in these emails.
    const id = url.searchParams.get('mid') || url.searchParams.get('f');
    if (!id || !/^\d{6,14}$/.test(id)) return null;
    return {
      board: 'naukri',
      jobId: id,
      key: `naukri:rmj:${id}`,
      canonicalUrl: url.toString(),
    };
  }

  if (/(^|\.)naukri\.com$/.test(host)) {
    // /job-listings-<slug>-<id> (id is the trailing 9-14 digits) or ?jobId=
    const id =
      path.match(/\/job-listings-[^/]*?-(\d{9,14})\/?$/i)?.[1] ||
      url.searchParams.get('jobId') ||
      url.searchParams.get('jobid') ||
      null;
    if (!id || !/^\d{6,14}$/.test(id)) return null;
    const canonicalPath = /\/job-listings-/i.test(path) ? path : null;
    return {
      board: 'naukri',
      jobId: id,
      key: `naukri:${id}`,
      canonicalUrl: canonicalPath
        ? `https://www.naukri.com${canonicalPath}`
        : `https://www.naukri.com/job-listings-${id}`,
    };
  }

  if (/(^|\.)instahyre\.com$/.test(host)) {
    // /job-312345-backend-engineer-at-zeta-bangalore/
    const id = path.match(/\/job-(\d{3,})(?:[-/]|$)/i)?.[1] || null;
    if (!id) return null;
    return {
      board: 'instahyre',
      jobId: id,
      key: `instahyre:${id}`,
      canonicalUrl: `https://www.instahyre.com${path}`,
    };
  }

  return null;
}

/**
 * Dedupe key for an alert job link: board job id when we can read one,
 * otherwise host+path (the previous behaviour).
 */
export function alertJobKey(url: string): string {
  const ref = parseAlertJobRef(url);
  if (ref) return ref.key;
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

const MAX_REDIRECT_DEPTH = 3;

/**
 * Peel click-tracking wrappers off alert links so the board job URL is visible:
 *   - Indeed `cts.indeed.com/v3/<gzip+base64 JSON>/…` → JSON `u`
 *   - ESP click links `…/CL0/<percent-encoded URL>/1/…` (Instahyre via SES)
 *   - `?url=` / `?u=` / `?redirect=` / `?dest=` style redirects
 * Only the target URL is kept; any other tracking payload is discarded.
 */
export function unwrapAlertRedirect(rawUrl: string): string {
  let current = rawUrl;
  for (let depth = 0; depth < MAX_REDIRECT_DEPTH; depth += 1) {
    const next = unwrapOnce(current);
    if (!next || next === current) return current;
    current = next;
  }
  return current;
}

function unwrapOnce(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (/(^|\.)cts\.indeed\.com$/i.test(url.host)) {
    const blob = url.pathname.split('/').filter(Boolean)[1];
    if (!blob) return null;
    try {
      const json = gunzipSync(
        Buffer.from(blob.replace(/-/g, '+').replace(/_/g, '/'), 'base64'),
      ).toString('utf8');
      const target = (JSON.parse(json) as { u?: unknown }).u;
      return typeof target === 'string' && /^https?:\/\//i.test(target)
        ? target
        : null;
    } catch {
      return null;
    }
  }

  const cl0 = rawUrl.match(/\/CL0\/(https?(?::|%3A)[^/]+)/i);
  if (cl0?.[1]) {
    try {
      return decodeURIComponent(cl0[1]);
    } catch {
      return null;
    }
  }

  for (const key of [
    'url',
    'u',
    'redirect',
    'redirect_url',
    'dest',
    'target',
  ]) {
    const value = url.searchParams.get(key);
    if (value && /^https?:\/\//i.test(value)) return value;
  }
  return null;
}
