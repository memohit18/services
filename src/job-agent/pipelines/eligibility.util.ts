export type EligibilityResult = {
  remoteClass: string;
  geoEligibility: string;
  geoNotes: string | null;
};

/**
 * MVP hard filter heuristics for remote + India eligibility.
 * Unclear cases go to needs_review — never force ineligible from weak signals alone.
 */
export function classifyEligibility(input: {
  locationText?: string | null;
  descriptionText?: string | null;
  remoteOnly?: boolean;
}): EligibilityResult {
  const haystack = `${input.locationText ?? ''} ${input.descriptionText ?? ''}`.toLowerCase();

  const mentionsRemote =
    /\bremote\b/.test(haystack) ||
    /\bwork from home\b/.test(haystack) ||
    /\bwfh\b/.test(haystack);
  const mentionsHybrid = /\bhybrid\b/.test(haystack);
  const mentionsOnsite =
    /\bonsite\b/.test(haystack) ||
    /\bon-site\b/.test(haystack) ||
    /\bin office\b/.test(haystack);

  const mentionsIndia =
    /\bindia\b/.test(haystack) ||
    /\bbengaluru\b/.test(haystack) ||
    /\bbangalore\b/.test(haystack) ||
    /\bhyderabad\b/.test(haystack) ||
    /\bpune\b/.test(haystack) ||
    /\bdelhi\b/.test(haystack) ||
    /\bmumbai\b/.test(haystack) ||
    /\bchennai\b/.test(haystack);

  const mentionsUsOnly =
    /\bunited states only\b/.test(haystack) ||
    /\bus only\b/.test(haystack) ||
    /\bmust be (located|based) in the (us|usa|united states)\b/.test(haystack);

  let remoteClass = 'unclear';
  if (mentionsRemote && !mentionsHybrid && !mentionsOnsite) remoteClass = 'worldwide';
  else if (mentionsRemote && mentionsIndia) remoteClass = 'country';
  else if (mentionsHybrid) remoteClass = 'hybrid';
  else if (mentionsOnsite) remoteClass = 'onsite';

  if (mentionsUsOnly && !mentionsIndia) {
    return {
      remoteClass,
      geoEligibility: 'ineligible',
      geoNotes: 'Listing appears US-only',
    };
  }

  if (input.remoteOnly !== false) {
    if (remoteClass === 'hybrid' || remoteClass === 'onsite') {
      return {
        remoteClass,
        geoEligibility: 'ineligible',
        geoNotes: 'Remote-only preference rejects hybrid/onsite',
      };
    }
  }

  if (mentionsRemote && mentionsIndia) {
    return {
      remoteClass: remoteClass === 'worldwide' ? 'country' : remoteClass,
      geoEligibility: 'eligible',
      geoNotes: 'Remote + India signals present',
    };
  }

  if (mentionsRemote && !mentionsUsOnly) {
    return {
      remoteClass,
      geoEligibility: 'needs_review',
      geoNotes: 'Remote mentioned but India authorization unclear',
    };
  }

  return {
    remoteClass,
    geoEligibility: 'needs_review',
    geoNotes: 'Insufficient remote/geo signals',
  };
}
