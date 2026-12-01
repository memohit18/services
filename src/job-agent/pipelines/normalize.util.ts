const EMPLOYMENT_MAP: Array<{ pattern: RegExp; value: string }> = [
  { pattern: /\bfull[-\s]?time\b/i, value: 'full_time' },
  { pattern: /\bpart[-\s]?time\b/i, value: 'part_time' },
  { pattern: /\bcontract\b/i, value: 'contract' },
  { pattern: /\bintern(ship)?\b/i, value: 'internship' },
  { pattern: /\bfreelance\b|\bconsultant\b/i, value: 'freelance' },
];

export function normalizeEmploymentType(
  value: string | null | undefined,
): string | null {
  if (!value?.trim()) return null;
  const trimmed = value.trim();
  for (const entry of EMPLOYMENT_MAP) {
    if (entry.pattern.test(trimmed)) return entry.value;
  }
  const lowered = trimmed.toLowerCase().replace(/[-\s]+/g, '_');
  if (
    ['full_time', 'part_time', 'contract', 'internship', 'freelance'].includes(
      lowered,
    )
  ) {
    return lowered;
  }
  return trimmed.slice(0, 40);
}

export function normalizeCompanyName(name: string) {
  return name
    .replace(/\s+/g, ' ')
    .replace(/\b(inc|llc|ltd|limited|corp|corporation)\.?$/i, '')
    .trim();
}

export function domainFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

export function normalizeTitle(title: string) {
  return title.replace(/\s+/g, ' ').trim();
}
