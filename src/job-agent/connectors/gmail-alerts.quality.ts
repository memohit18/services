/**
 * Detect titles that are tracking tokens / opaque IDs rather than real roles
 * (e.g. "9AcanJPI We4Uz6qlhXDgixNsgk=473" from Jobtogether click URLs).
 */

const ROLE_WORD_RE =
  /\b(engineer|developer|designer|manager|analyst|scientist|lead|director|intern|founder|specialist|architect|consultant|recruiter|officer|associate|coordinator|executive|head|principal|staff|senior|junior|fullstack|full-stack|frontend|front-end|backend|back-end|devops|sre|product|marketing|sales|data|qa|mobile|ios|android|security|support|teacher|writer|editor|nurse|doctor|lawyer|accountant|ops|operations|research|swe|fte)\b/i;

/** Base64 / opaque token: needs padding `=` or long no-space random-looking slug. */
const OPAQUE_TOKEN_RE =
  /^(?:[A-Za-z0-9+/]{10,}={1,2}\d*|[A-Za-z0-9+/]{16,}={0,2})$/;

export function isGarbageJobTitle(title: string | null | undefined): boolean {
  const value = (title || '').trim();
  if (!value) return true;
  if (value.length < 3) return true;

  // Real role copy always wins.
  if (ROLE_WORD_RE.test(value)) return false;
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
    (digits >= 1 || /[A-Z]/.test(compact) && /[a-z]/.test(compact))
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

/** Title is usable if it is not garbage and looks like human job copy. */
export function isUsableJobTitle(title: string | null | undefined): boolean {
  const value = (title || '').trim();
  if (!value || isGarbageJobTitle(value)) return false;
  if (ROLE_WORD_RE.test(value)) return true;
  if (/\bat\s+[A-Z]/i.test(value)) return true;
  const words = value.split(/\s+/).filter(Boolean);
  if (
    words.length >= 2 &&
    words.every((w) => /^[A-Za-z][A-Za-z0-9+/#.&'-]*$/.test(w)) &&
    words.some((w) => w.length >= 4)
  ) {
    return true;
  }
  return false;
}

/** Click-tracking / opaque redirect paths that never yield a real title. */
export function isTrackingOrOpaqueJobUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    // Known ATS / job-board detail URLs are fine even when the last segment is numeric.
    if (
      /(linkedin\.com\/jobs|indeed\.com|glassdoor\.com|lever\.co|greenhouse\.io|ashbyhq\.com|boards\.|\/jobs\/|\/job\/)/i.test(
        parsed.host + path,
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
