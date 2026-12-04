import { z } from 'zod';

export const MatchLlmSchema = z.object({
  softScore: z.number().min(0).max(100),
  recommendation: z.enum(['strong_apply', 'apply', 'maybe', 'skip']),
  rationale: z.string().max(2000),
});

export type MatchLlmPayload = z.infer<typeof MatchLlmSchema>;

export function buildMatchPrompt(input: {
  profile: Record<string, unknown>;
  preferences: Record<string, unknown>;
  skills: string[];
  job: Record<string, unknown>;
  deterministic: Record<string, unknown>;
}) {
  return [
    'You are scoring a job match for a job-search agent.',
    'Hard filters are already applied. Do NOT recommend apply/strong_apply if deterministic.hardRejected is true.',
    'Use profile current/expected CTC and preference salary targets when judging pay fit.',
    'If expected CTC is set, prefer roles near that band (margin already applied in deterministic.salaryTarget).',
    'If expected CTC is missing, prefer roles at or above current CTC.',
    'Return ONLY valid JSON with keys: softScore (0-100), recommendation (strong_apply|apply|maybe|skip), rationale.',
    '',
    `deterministic=${JSON.stringify(input.deterministic)}`,
    `profile=${JSON.stringify(input.profile)}`,
    `preferences=${JSON.stringify(input.preferences)}`,
    `skills=${JSON.stringify(input.skills)}`,
    `job=${JSON.stringify(input.job)}`,
  ].join('\n');
}
