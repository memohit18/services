/**
 * Detect titles that are tracking tokens / opaque IDs / email CTAs rather than
 * real roles (e.g. "Learn More", "9AcanJPI…=473").
 */

const ROLE_WORD_RE =
  /\b(engineer|developer|designer|manager|analyst|scientist|lead|director|intern|founder|specialist|architect|consultant|recruiter|officer|associate|coordinator|executive|head|principal|staff|senior|junior|fullstack|full-stack|frontend|front-end|backend|back-end|devops|sre|product|marketing|sales|data|qa|mobile|ios|android|security|support|teacher|writer|editor|nurse|doctor|lawyer|accountant|ops|operations|research|swe|fte|programmer|technician|administrator|sysadmin|pm|tpm|em|owner|partner|advisor|coach|trainer|chef|pilot)\b/i;

/**
 * A real title names a role (a noun), not just a domain word: "Security
 * Advice" or "Data" are not jobs, "Security Engineer" is.
 */
const ROLE_NOUN_RE =
  /\b(engineers?|developers?|designers?|managers?|analysts?|scientists?|lead|leads|director|intern|internship|founder|specialist|architect|consultant|recruiter|officer|associate|coordinator|executive|head|principal|administrator|admin|programmer|technician|tester|sde|sdet|swe|sre|devops|fullstack|full[\s-]stack|frontend|front-end|backend|back-end|mern|mean|writer|editor|teacher|tutor|lecturer|professor|instructor|nurse|doctor|lawyer|counsel|accountant|auditor|controller|advisor|adviser|coach|trainer|chef|pilot|owner|partner|researcher|representative|assistant|agent|operator|strategist|marketer|producer|expert|fellow|trainee|apprentice|cto|ceo|cfo|coo|vp|president|planner|buyer|clerk|driver|mechanic|electrician|evangelist|advocate|ops)\b/i;

/** Alert footer / safety / account copy that must never become a job. */
const ALERT_CHROME_RE =
  /\b(block this recruiter|report (this|fake|a fake)|fake job|security advice|keep your .{0,30}profile|edit profile|update your profile|complete your profile|job alert|jobs? like this|\d+\s+new\b.{0,40}\b(vacanc\w*|jobs?|openings?|roles?|positions?)|get more jobs|download (the )?app|get app|privacy policy|help cent(er|re))\b/i;

/** Base64 / opaque token: needs padding `=` or long no-space random-looking slug. */
const OPAQUE_TOKEN_RE =
  /^(?:[A-Za-z0-9+/]{10,}={1,2}\d*|[A-Za-z0-9+/]{16,}={0,2})$/;

/** Email chrome / CTA copy that must never become a job title or company. */
const CTA_OR_CHROME_RE =
  /^(learn more|click here|click here to .+|view (job|role|posting|listing|opening)|apply now|apply here|see (more|details)|read more|continue|sign up|log in|login|unsubscribe|manage (email )?preferences|email preferences|update preferences|view in browser|open in (app|browser)|here|hi|hello|hey|dear|thanks|thank you|regards|best|ok|yes|no)$/i;

const CTA_CONTAINS_RE =
  /\b(unsubscribe|manage (your )?email preferences|email preferences|click here to (unsubscribe|manage)|view in browser|opting out)\b/i;

export function isCtaOrChromeText(value: string | null | undefined): boolean {
  const text = (value || '').trim();
  if (!text) return true;
  if (CTA_OR_CHROME_RE.test(text)) return true;
  if (CTA_CONTAINS_RE.test(text)) return true;
  if (ALERT_CHROME_RE.test(text)) return true;
  return false;
}

export function isGarbageJobTitle(title: string | null | undefined): boolean {
  const value = (title || '').trim();
  if (!value) return true;
  if (value.length < 3) return true;
  if (isCtaOrChromeText(value)) return true;

  // Seniority adjectives alone are not roles ("Senior" from a broken parse).
  if (
    /^(senior|junior|staff|principal|lead|mid|mid-level|entry|entry-level)$/i.test(
      value,
    )
  ) {
    return true;
  }

  // Real role copy always wins (after CTA / seniority-only check).
  if (ROLE_WORD_RE.test(value) && value.split(/\s+/).length >= 2) return false;
  if (ROLE_WORD_RE.test(value) && !/^(senior|junior|staff|principal|lead)$/i.test(value)) {
    return false;
  }
  if (/\bat\s+[A-Za-z]/i.test(value)) return false;

  const compact = value.replace(/\s+/g, '');
  const words = value.split(/\s+/).filter(Boolean);

  // Opaque tokens with `=` padding (classic base64 leftovers).
  if (/=/.test(value) && OPAQUE_TOKEN_RE.test(compact)) return true;
  if (/=/.test(value) && !/\s/.test(value.replace(/\s+\d+$/, ''))) return true;

  // Single/few tokens that look like encoded IDs once spaces (from -/_ ) are removed.
  if (words.length <= 3 && OPAQUE_TOKEN_RE.test(compact)) return true;
  if (
    words.length <= 3 &&
    /^[A-Za-z0-9+/=_-]{16,}$/.test(compact) &&
    !/[aeiouAEIOU]{2,}/.test(compact)
  ) {
    return true;
  }

  // Mixed-case blob with digits and almost no real words.
  const letters = (compact.match(/[A-Za-z]/g) || []).length;
  const digits = (compact.match(/\d/g) || []).length;
  if (letters === 0) return true;
  const vowels = (compact.match(/[aeiouAEIOU]/g) || []).length;
  const vowelRatio = vowels / Math.max(letters, 1);
  if (
    words.length <= 3 &&
    vowelRatio < 0.18 &&
    letters >= 12 &&
    (digits >= 1 || (/[A-Z]/.test(compact) && /[a-z]/.test(compact)))
  ) {
    return true;
  }

  // UUID / hex ids
  if (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      compact,
    )
  ) {
    return true;
  }
  if (/^[0-9a-f]{16,}$/i.test(compact)) return true;

  if (/^(job from gmail alert|unknown|n\/a|null|undefined)$/i.test(value)) {
    return true;
  }

  return false;
}

/**
 * Title is usable if it is not garbage and names a role. Any-two-words copy
 * ("Security Advice", a person's name, footer text) is no longer accepted.
 */
export function isUsableJobTitle(title: string | null | undefined): boolean {
  const value = (title || '').trim();
  if (!value || isGarbageJobTitle(value) || isCtaOrChromeText(value)) {
    return false;
  }
  // Require a concrete role phrase — not a lone seniority word.
  if (/^(senior|junior|staff|principal|lead)$/i.test(value)) return false;
  // Sentences are not titles ("block this recruiter from searching your resume.").
  if (/[.!?]$/.test(value) && !/\b(sr|jr|engg|mgr)\.$/i.test(value)) {
    return false;
  }
  if (value.split(/\s+/).filter(Boolean).length > 16) return false;
  return ROLE_NOUN_RE.test(value);
}

export function isUsableCompanyName(name: string | null | undefined): boolean {
  const value = (name || '').trim();
  if (!value || value.length < 2) return false;
  if (isCtaOrChromeText(value)) return false;
  if (/\band\s+\d+\s+more\s+jobs?\b/i.test(value)) return false;
  if (/^new\s+jobs?\s*:/i.test(value)) return false;
  if (/^(unknown company|unknown|n\/a|null|hi|hello|hey|dear)$/i.test(value)) {
    return false;
  }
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
    'wellfound',
    'angel',
    'otta',
    'notifier',
    'mail',
    'email',
    'news',
    'noreply',
    'no-reply',
  ];
  if (blocked.includes(value.toLowerCase())) return false;
  return true;
}

/** Click-tracking / opaque redirect paths that never yield a real title. */
export function isTrackingOrOpaqueJobUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    const hostPath = `${parsed.host}${path}`;

    if (
      /(unsubscribe|preferenc|privacy|terms|support|settings\/email)/i.test(
        hostPath,
      )
    ) {
      return true;
    }

    // Known ATS / job-board detail URLs are fine even when the last segment is numeric.
    if (
      /(linkedin\.com\/jobs|indeed\.com|my\.naukri\.com\/.*applybroadcastmail|glassdoor\.com|lever\.co|greenhouse\.io|ashbyhq\.com|wellfound\.com\/jobs|angel\.co\/jobs|boards\.|\/jobs\/|\/job\/)/i.test(
        hostPath,
      )
    ) {
      return false;
    }
    if (
      /(\/r\/|\/c\/|\/l\/|\/click\/|\/trk\/|\/track\/|\/redirect\/|\/outbound\/|\/email\/)/i.test(
        path,
      )
    ) {
      return true;
    }
    const last = path.split('/').filter(Boolean).pop() || '';
    // Pure numeric ATS ids are OK when not on a tracker path.
    if (/^\d{5,}$/.test(last)) return false;
    const decoded = decodeURIComponent(last).replace(/[-_]+/g, ' ').trim();
    if (isGarbageJobTitle(decoded)) return true;
    if (
      /^[A-Za-z0-9+/=_-]{20,}$/.test(last) &&
      !/job|apply|career/i.test(last)
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Turn `5149742-full-stack-developer` into `Full Stack Developer`. */
export function titleFromJobSlug(segment: string): string | null {
  let decoded = decodeURIComponent(segment).trim();
  if (!decoded) return null;
  // Wellfound / board style: leading numeric id + slug
  decoded = decoded.replace(/^\d{3,}[-_]+/, '');
  decoded = decoded.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!decoded || decoded.length < 3) return null;
  if (/^(job|jobs|apply|view|opening|r|c|l|click)$/i.test(decoded)) return null;
  if (isGarbageJobTitle(decoded) || isCtaOrChromeText(decoded)) return null;

  const titled = decoded
    .split(' ')
    .map((word) => {
      if (/^(ios|ai|ml|qa|sre|fte|ui|ux)$/i.test(word)) return word.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');

  return isUsableJobTitle(titled) ? titled.slice(0, 120) : null;
}
