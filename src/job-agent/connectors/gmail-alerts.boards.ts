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
