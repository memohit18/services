import { createHash } from 'crypto';

function normalizePart(value: string | null | undefined) {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function hostPath(url: string | null | undefined) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`.toLowerCase();
  } catch {
    return normalizePart(url);
  }
}

/** Canonical fingerprint used for global JobPosting dedupe. */
export function buildJobFingerprint(input: {
  title: string;
  companyName: string;
  applyUrl?: string | null;
  sourceUrl?: string | null;
  remoteClass?: string | null;
}) {
  const material = [
    normalizePart(input.title),
    normalizePart(input.companyName),
    hostPath(input.applyUrl ?? input.sourceUrl),
    normalizePart(input.remoteClass),
  ].join('|');

  return createHash('sha256').update(material).digest('hex');
}
