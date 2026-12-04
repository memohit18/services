/**
 * Detect aggregate / weekly digest alert subjects & titles that are not a
 * single job posting (e.g. "Your Top Job matches of the week - From Jobtogether").
 */
const DIGEST_TITLE_RE = [
  /\bof the week\b/i,
  /\bjob\s*matches?\b/i,
  /\bjobs?\s+(digest|round.?up|newsletter)\b/i,
  /\b(weekly|daily|monthly)\s+.{0,40}\bjobs?\b/i,
  /\btop\s+.{0,40}\bjobs?\b/i,
  /\b\d+\s+(new\s+)?jobs?\b/i,
  /\band\s+\d+\s+more\s+jobs?\b/i,
  /^new\s+jobs?\s*:/i,
  /\bjobs?\s+for\s+you\b/i,
  /\brecommended\s+jobs?\b/i,
  /\bjobs?\s+you\s+may\s+like\b/i,
  /\bfrom\s+jobtogether\b/i,
  /\bjobtogether\b/i,
  /\bi'?ve\s+found\s+\d+\s+new\s+jobs?\b/i,
];

const SINGLE_ROLE_HINT_RE =
  /\b(engineer|developer|designer|manager|analyst|scientist|lead|director|intern|founder|specialist|architect|consultant|recruiter)\b/i;

const AGGREGATE_HINT_RE =
  /\b(matches?|digest|round.?up|of the week|for you|more jobs?|new jobs?\s*:)\b/i;

export function isDigestAggregateTitle(title: string | null | undefined): boolean {
  const value = (title || '').trim();
  if (!value) return false;
  if (!DIGEST_TITLE_RE.some((pattern) => pattern.test(value))) return false;
  // "Senior Engineer — top of the week bonus" style single roles still pass.
  // Wellfound "New jobs: Full Stack Developer at X and 1 more jobs" must stay digest.
  if (SINGLE_ROLE_HINT_RE.test(value) && !AGGREGATE_HINT_RE.test(value)) {
    return false;
  }
  return true;
}

export function isDigestAlertMessage(input: {
  subject: string;
  snippet?: string;
  bodyText?: string;
}): boolean {
  if (isDigestAggregateTitle(input.subject)) return true;
  const haystack = [input.subject, input.snippet, (input.bodyText || '').slice(0, 800)]
    .filter(Boolean)
    .join('\n');
  return (
    /\b(jobs?\s+in\s+this\s+(email|digest)|here\s+are\s+.{0,20}\bjobs?|top\s+matches?\s+this\s+week)\b/i.test(
      haystack,
    ) ||
    /\bview\s+all\s+\d+\s+jobs?\b/i.test(haystack) ||
    /\bi'?ve\s+found\s+\d+\s+new\s+jobs?\b/i.test(haystack)
  );
}
