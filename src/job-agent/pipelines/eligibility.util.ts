export type EligibilityResult = {
  remoteClass: string;
  geoEligibility: 'eligible' | 'ineligible' | 'needs_review';
  geoNotes: string | null;
  visaSponsorship: boolean;
};

export type EligibilityInput = {
  locationText?: string | null;
  descriptionText?: string | null;
  /** Prefer remote roles. Defaults to true. */
  remoteOnly?: boolean;
  /**
   * ISO-ish country codes the user can work from / is authorized in
   * (e.g. IN, US). Empty → resolved via homeCountry / default IN for remote.
   */
  workAuthorizationCountries?: string[] | null;
  /** Profile country (IN / India / etc.) used when prefs omit work auth. */
  homeCountry?: string | null;
};

type CountryProfile = {
  code: string;
  aliases: string[];
  cities: string[];
};

const COUNTRY_PROFILES: CountryProfile[] = [
  {
    code: 'IN',
    aliases: ['india', 'indian', 'bharat', 'in'],
    cities: [
      'bengaluru',
      'bangalore',
      'hyderabad',
      'pune',
      'delhi',
      'new delhi',
      'mumbai',
      'chennai',
      'noida',
      'gurgaon',
      'gurugram',
      'kolkata',
      'ahmedabad',
      'jaipur',
      'chandigarh',
      'kochi',
      'trivandrum',
      'thiruvananthapuram',
    ],
  },
  {
    code: 'US',
    aliases: [
      'united states',
      'united states of america',
      'usa',
      'u.s.a',
      'u.s.',
      'u.s',
      'america',
      'us',
    ],
    cities: [
      'san francisco',
      'new york',
      'seattle',
      'austin',
      'boston',
      'chicago',
      'los angeles',
      'denver',
      'atlanta',
      'dallas',
      'washington dc',
      'washington, dc',
    ],
  },
  {
    code: 'CA',
    aliases: ['canada', 'canadian', 'ca'],
    cities: ['toronto', 'vancouver', 'montreal', 'ottawa', 'calgary'],
  },
  {
    code: 'GB',
    aliases: ['united kingdom', 'uk', 'u.k.', 'britain', 'england', 'gb'],
    cities: ['london', 'manchester', 'edinburgh', 'birmingham'],
  },
  {
    code: 'DE',
    aliases: ['germany', 'german', 'deutschland', 'de'],
    cities: ['berlin', 'munich', 'hamburg', 'frankfurt'],
  },
  {
    code: 'SG',
    aliases: ['singapore', 'sg'],
    cities: ['singapore'],
  },
];

const DEFAULT_REMOTE_AUTH = ['IN'];

/**
 * Classify remote + geo fit for a listing against the seeker's work auth.
 *
 * Policy (remote seekers):
 * - Country-restricted remote (e.g. Remote-USA) without home-country allow → ineligible
 * - Clear home-country / worldwide allow → eligible
 * - Country unclear → eligible only when visa/sponsorship is offered; otherwise ineligible
 * - Hybrid/onsite rejected when remoteOnly
 *
 * If the user set remote but forgot work-auth country, we fall back to profile
 * country, then IN — so India-based seekers are not flooded with US-only remotes.
 */
export function classifyEligibility(input: EligibilityInput): EligibilityResult {
  const haystack = normalizeHaystack(
    `${input.locationText ?? ''}\n${input.descriptionText ?? ''}`,
  );
  const locationHaystack = normalizeHaystack(input.locationText ?? '');
  const remoteOnly = input.remoteOnly !== false;
  const authCountries = resolveWorkAuthCountries({
    workAuthorizationCountries: input.workAuthorizationCountries,
    homeCountry: input.homeCountry,
    remoteOnly,
  });

  const mentionsRemote =
    /\bremote\b/.test(haystack) ||
    /\bwork from home\b/.test(haystack) ||
    /\bwfh\b/.test(haystack) ||
    /\bwork from anywhere\b/.test(haystack);
  const mentionsHybrid = /\bhybrid\b/.test(haystack);
  const mentionsOnsite =
    /\bonsite\b/.test(haystack) ||
    /\bon-site\b/.test(haystack) ||
    /\bin[\s-]office\b/.test(haystack) ||
    /\boffice[\s-]based\b/.test(haystack);

  const visaSponsorship = detectsVisaSponsorship(haystack);
  const worldwideRemote = detectsWorldwideRemote(haystack);
  const homeFriendly = authCountries.some((code) =>
    countryMentioned(haystack, code),
  );
  const restrictedAway = detectsRestrictedAwayFromAuth(
    haystack,
    locationHaystack,
    authCountries,
  );

  let remoteClass = 'unclear';
  if (mentionsRemote && !mentionsHybrid && !mentionsOnsite) {
    remoteClass = worldwideRemote
      ? 'worldwide'
      : homeFriendly
        ? 'country'
        : restrictedAway
          ? 'country'
          : 'worldwide';
  } else if (mentionsRemote && homeFriendly) {
    remoteClass = 'country';
  } else if (mentionsHybrid) {
    remoteClass = 'hybrid';
  } else if (mentionsOnsite) {
    remoteClass = 'onsite';
  }

  if (restrictedAway && !homeFriendly && !worldwideRemote) {
    // US/UK/etc-only roles stay only when sponsorship is offered so the
    // seeker could relocate/authorize — otherwise drop them from the feed.
    if (visaSponsorship) {
      return {
        remoteClass,
        geoEligibility: 'eligible',
        geoNotes: `Role is outside ${authCountries.join(
          ', ',
        )} but visa/sponsorship is offered`,
        visaSponsorship,
      };
    }
    return {
      remoteClass,
      geoEligibility: 'ineligible',
      geoNotes: `Listing appears restricted outside your work countries (${authCountries.join(
        ', ',
      )}) with no visa sponsorship`,
      visaSponsorship,
    };
  }

  if (remoteOnly && (remoteClass === 'hybrid' || remoteClass === 'onsite')) {
    return {
      remoteClass,
      geoEligibility: 'ineligible',
      geoNotes: 'Remote-only preference rejects hybrid/onsite',
      visaSponsorship,
    };
  }

  if (homeFriendly && (mentionsRemote || !remoteOnly)) {
    return {
      remoteClass: mentionsRemote
        ? remoteClass === 'worldwide'
          ? 'country'
          : remoteClass
        : remoteClass,
      geoEligibility: 'eligible',
      geoNotes: `Listing mentions your work country (${authCountries.join(', ')})`,
      visaSponsorship,
    };
  }

  if (worldwideRemote) {
    return {
      remoteClass: 'worldwide',
      geoEligibility: 'eligible',
      geoNotes: 'Listing allows work from anywhere / worldwide remote',
      visaSponsorship,
    };
  }

  // Country not listed clearly: only keep when visa/sponsorship is offered so
  // the seeker could theoretically relocate / get authorized.
  if (visaSponsorship && (mentionsRemote || !locationHaystack)) {
    return {
      remoteClass: mentionsRemote ? remoteClass : remoteClass,
      geoEligibility: 'eligible',
      geoNotes:
        'Work country unclear, but visa/sponsorship is mentioned — kept for review',
      visaSponsorship,
    };
  }

  if (mentionsRemote) {
    return {
      remoteClass,
      geoEligibility: 'ineligible',
      geoNotes: `Remote role does not list work eligibility for ${authCountries.join(
        ', ',
      )} and does not mention visa sponsorship`,
      visaSponsorship,
    };
  }

  // Non-remote / unclear listing with no usable geo signal.
  if (!locationHaystack && visaSponsorship) {
    return {
      remoteClass,
      geoEligibility: 'needs_review',
      geoNotes: 'Location missing; visa/sponsorship mentioned',
      visaSponsorship,
    };
  }

  return {
    remoteClass,
    geoEligibility: 'ineligible',
    geoNotes: `Insufficient location/work-auth signals for ${authCountries.join(
      ', ',
    )}${visaSponsorship ? '' : ' (no visa sponsorship listed)'}`,
    visaSponsorship,
  };
}

export function resolveWorkAuthCountries(input: {
  workAuthorizationCountries?: string[] | null;
  homeCountry?: string | null;
  remoteOnly?: boolean;
}): string[] {
  const fromPrefs = normalizeCountryList(input.workAuthorizationCountries);
  if (fromPrefs.length) return fromPrefs;

  const fromProfile = normalizeCountryCode(input.homeCountry);
  if (fromProfile) return [fromProfile];

  // Remote seeker forgot country → default India (current product audience).
  if (input.remoteOnly !== false) return [...DEFAULT_REMOTE_AUTH];
  return [...DEFAULT_REMOTE_AUTH];
}

export function normalizeCountryCode(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  if (!raw) return null;

  if (/^[a-z]{2}$/.test(raw)) return raw.toUpperCase();

  for (const profile of COUNTRY_PROFILES) {
    if (profile.code.toLowerCase() === raw) return profile.code;
    if (profile.aliases.some((alias) => alias === raw || raw.includes(alias))) {
      return profile.code;
    }
  }
  return raw.length <= 3 ? raw.toUpperCase() : null;
}

function normalizeCountryList(values: string[] | null | undefined): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const value of values) {
    const code = normalizeCountryCode(value);
    if (code && !out.includes(code)) out.push(code);
  }
  return out;
}

function normalizeHaystack(value: string): string {
  return value
    .toLowerCase()
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function countryMentioned(haystack: string, code: string): boolean {
  const profile = COUNTRY_PROFILES.find((item) => item.code === code);
  if (!profile) {
    return new RegExp(`\\b${escapeRegExp(code.toLowerCase())}\\b`).test(
      haystack,
    );
  }

  for (const alias of profile.aliases) {
    // Skip 2-letter codes in free text ("in"/"us" are too noisy).
    if (alias.length <= 2) continue;
    if (haystack.includes(alias)) return true;
  }

  // Require a separator so "remote in the United States" is not treated as India.
  if (
    code === 'IN' &&
    (/\bremote\s*[-/|:]\s*(in|ind|india)\b/.test(haystack) ||
      /\bremote[\s/_-]+india\b/.test(haystack) ||
      /\b(india|ind)[\s/_-]+remote\b/.test(haystack))
  ) {
    return true;
  }
  if (
    code === 'US' &&
    (/\bremote\s*[-/|:]\s*(us|usa|u\.s\.?|united states)\b/.test(haystack) ||
      /\bremote[\s/_-]+(us|usa|u\.s\.?)\b/.test(haystack) ||
      /\b(us|usa|u\.s\.?|united states)[\s/_-]+remote\b/.test(haystack))
  ) {
    return true;
  }

  return profile.cities.some((city) => haystack.includes(city));
}

function detectsWorldwideRemote(haystack: string): boolean {
  return (
    /\bwork from anywhere\b/.test(haystack) ||
    /\bremote worldwide\b/.test(haystack) ||
    /\bworldwide remote\b/.test(haystack) ||
    /\bremote\s*[-:]?\s*anywhere\b/.test(haystack) ||
    /\bglobally remote\b/.test(haystack) ||
    /\bremote\s*\(?(global|worldwide|anywhere)\)?\b/.test(haystack) ||
    /\bhire(?:s|ing)? (?:from )?anywhere\b/.test(haystack) ||
    /\bopen to remote candidates (?:from )?anywhere\b/.test(haystack)
  );
}

function detectsVisaSponsorship(haystack: string): boolean {
  if (
    /\b(no|not|without|won't|will not|cannot|can't)\s+(provide\s+)?(visa|sponsorship)\b/.test(
      haystack,
    ) ||
    /\b(visa|sponsorship)\s+(not|isn't|is not)\s+(available|provided|offered)\b/.test(
      haystack,
    ) ||
    /\bunable to sponsor\b/.test(haystack) ||
    /\bdoes not sponsor\b/.test(haystack) ||
    /\bwe do not sponsor\b/.test(haystack)
  ) {
    return false;
  }

  return (
    /\bvisa sponsorship\b/.test(haystack) ||
    /\bsponsor(?:s|ship|ing)? (?:a |an |your )?visa\b/.test(haystack) ||
    /\bwill sponsor\b/.test(haystack) ||
    /\bsponsorship available\b/.test(haystack) ||
    /\bcan sponsor\b/.test(haystack) ||
    /\bh1[\s-]?b\b/.test(haystack) ||
    /\bwork visa\b/.test(haystack) ||
    /\brelocation (?:support|assistance|package)\b/.test(haystack) ||
    /\bvisa support\b/.test(haystack)
  );
}

function detectsRestrictedAwayFromAuth(
  haystack: string,
  locationHaystack: string,
  authCountries: string[],
): boolean {
  const authSet = new Set(authCountries);

  // Remote-USA / Remote (US) / US Remote / United States only, etc.
  const usRestricted =
    /\bremote[\s/_-]*\(?(us|usa|u\.s\.?a?|united states)\)?\b/.test(haystack) ||
    /\b\(?(us|usa|u\.s\.?a?|united states)\)?[\s/_-]*remote\b/.test(haystack) ||
    /\bremote in the (us|usa|u\.s\.?|united states)\b/.test(haystack) ||
    /\bunited states only\b/.test(haystack) ||
    /\busa? only\b/.test(haystack) ||
    /\bu\.s\.? only\b/.test(haystack) ||
    /\bmust be (located|based|living|reside) in the (us|usa|u\.s\.?|united states)\b/.test(
      haystack,
    ) ||
    /\b(candidates|applicants) must (be|reside|live) in the (us|usa|united states)\b/.test(
      haystack,
    ) ||
    /\bauthorized to work in the (us|usa|u\.s\.?|united states)\b/.test(
      haystack,
    ) ||
    /\bus[\s-]based (candidates|applicants) only\b/.test(haystack) ||
    /\bonly (open|hiring) (to|in) the (us|usa|united states)\b/.test(haystack);

  if (usRestricted && !authSet.has('US')) return true;

  const caRestricted =
    /\bremote[\s/_-]*\(?(canada|ca)\)?\b/.test(haystack) ||
    /\bcanada only\b/.test(haystack) ||
    /\bauthorized to work in canada\b/.test(haystack);
  if (caRestricted && !authSet.has('CA')) return true;

  const ukRestricted =
    /\bremote[\s/_-]*\(?(uk|u\.k\.|united kingdom|britain)\)?\b/.test(
      haystack,
    ) ||
    /\buk only\b/.test(haystack) ||
    /\bright to work in the (uk|united kingdom)\b/.test(haystack);
  if (ukRestricted && !authSet.has('GB')) return true;

  const euAuth = new Set(['DE', 'FR', 'NL', 'IE', 'ES', 'IT', 'SE', 'PL', 'PT', 'AT', 'BE']);
  const euRestricted =
    /\bremote[\s/_-]*\(?(eu|europe|eea)\)?\b/.test(haystack) ||
    /\beu only\b/.test(haystack) ||
    /\bright to work in the (eu|eea|europe)\b/.test(haystack);
  if (euRestricted && !authCountries.some((code) => euAuth.has(code))) {
    return true;
  }

  // Location field like "Remote-USA" / "United States" without worldwide allow.
  if (locationHaystack) {
    const locationLooksUs =
      countryMentioned(locationHaystack, 'US') ||
      /\b(us|usa|u\.s\.?)\b/.test(locationHaystack);
    if (
      locationLooksUs &&
      !authSet.has('US') &&
      !countryMentioned(locationHaystack, 'IN') &&
      !detectsWorldwideRemote(haystack) &&
      (/\bremote\b/.test(haystack) || /\bremote\b/.test(locationHaystack))
    ) {
      return true;
    }
  }

  return false;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
