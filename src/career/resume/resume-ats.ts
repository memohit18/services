import type { EnhancedResumePayload } from './resume-enhance.schema';

export type AtsCheck = {
  id: string;
  pass: boolean;
  severity: 'error' | 'warn' | 'info';
  message: string;
};

export type AtsReport = {
  score: number;
  ready: boolean;
  checks: AtsCheck[];
};

function clean(value?: string | null) {
  return (value || '').trim();
}

/**
 * Lightweight ATS readiness checks for the single-column text PDF we export.
 */
export function validateAtsResume(draft: EnhancedResumePayload): AtsReport {
  const checks: AtsCheck[] = [];

  checks.push({
    id: 'name',
    pass: Boolean(clean(draft.fullName)),
    severity: 'error',
    message: clean(draft.fullName)
      ? 'Candidate name present'
      : 'Add a full name (ATS parsers expect a clear name line)',
  });

  const contactOk = Boolean(clean(draft.email) || clean(draft.phone));
  checks.push({
    id: 'contact',
    pass: contactOk,
    severity: 'error',
    message: contactOk
      ? 'Contact email or phone present'
      : 'Add email or phone for ATS contact parsing',
  });

  checks.push({
    id: 'summary',
    pass: clean(draft.summary).length >= 40,
    severity: 'warn',
    message:
      clean(draft.summary).length >= 40
        ? 'Summary present'
        : 'Add a short professional summary (helps keyword matching)',
  });

  const experience = draft.experience ?? [];
  checks.push({
    id: 'experience',
    pass: experience.length > 0,
    severity: 'error',
    message:
      experience.length > 0
        ? `${experience.length} experience entr${experience.length === 1 ? 'y' : 'ies'}`
        : 'Add at least one work experience entry',
  });

  const bulletsOk = experience.every((job) => {
    const desc = clean(job.description);
    return desc.length >= 20;
  });
  checks.push({
    id: 'bullets',
    pass: experience.length === 0 ? false : bulletsOk,
    severity: 'warn',
    message: bulletsOk
      ? 'Experience entries include descriptions'
      : 'Each role should include bullet-style accomplishments',
  });

  const dated = experience.filter(
    (job) => clean(job.startDate) || clean(job.endDate),
  ).length;
  checks.push({
    id: 'dates',
    pass: experience.length === 0 ? false : dated === experience.length,
    severity: 'warn',
    message:
      experience.length > 0 && dated === experience.length
        ? 'Experience dates present'
        : 'Add start/end dates on experience for ATS chronology',
  });

  const skills = draft.skills ?? [];
  checks.push({
    id: 'skills',
    pass: skills.length >= 3,
    severity: 'warn',
    message:
      skills.length >= 3
        ? `${skills.length} skills listed`
        : 'List at least a few plain-text skills (no icons/graphics)',
  });

  checks.push({
    id: 'education',
    pass: (draft.education ?? []).length > 0,
    severity: 'info',
    message:
      (draft.education ?? []).length > 0
        ? 'Education section present'
        : 'Education missing (optional but recommended)',
  });

  checks.push({
    id: 'layout',
    pass: true,
    severity: 'info',
    message:
      'Export uses a single-column, text-first ATS layout (no tables/columns/graphics)',
  });

  const hardFails = checks.filter((c) => c.severity === 'error' && !c.pass);
  const softFails = checks.filter((c) => c.severity === 'warn' && !c.pass);
  const score = Math.max(
    0,
    Math.min(100, 100 - hardFails.length * 25 - softFails.length * 10),
  );

  return {
    score,
    ready: hardFails.length === 0,
    checks,
  };
}
