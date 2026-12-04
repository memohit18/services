import { z } from 'zod';
import {
  ParsedResumeEducationSchema,
  ParsedResumeExperienceSchema,
  ParsedResumeSkillSchema,
} from './resume-parse.schema';

export const EnhancedResumeSchema = z.object({
  fullName: z.string().trim().max(120).nullish(),
  headline: z.string().trim().max(200).nullish(),
  summary: z.string().trim().max(1200).nullish(),
  email: z.string().trim().max(160).nullish(),
  phone: z.string().trim().max(60).nullish(),
  location: z.string().trim().max(120).nullish(),
  links: z.array(z.string().trim().max(200)).max(8).default([]),
  skills: z.array(ParsedResumeSkillSchema).max(100).default([]),
  experience: z.array(ParsedResumeExperienceSchema).max(50).default([]),
  education: z.array(ParsedResumeEducationSchema).max(20).default([]),
});

export type EnhancedResumePayload = z.infer<typeof EnhancedResumeSchema>;

export function buildResumeEnhancePrompt(input: {
  context: string;
  current: unknown;
  profileHint?: string | null;
}): string {
  const clippedContext = input.context.slice(0, 12_000);
  const currentJson = JSON.stringify(input.current ?? {}, null, 2).slice(
    0,
    30_000,
  );
  const profile = (input.profileHint || '').slice(0, 2_000);

  return `You update a resume for a job seeker for an ATS-friendly, single-column text PDF.

Keep factual truthfulness: do not invent employers, degrees, or employment dates that are not supported by the current resume or profile. You MAY strengthen wording, add bullets grounded in the given context, and emphasize relevant skills.

Return ONLY valid JSON matching:
{
  "fullName": string | null,
  "headline": string | null,
  "summary": string | null,
  "email": string | null,
  "phone": string | null,
  "location": string | null,
  "links": string[],
  "skills": [{ "name": string, "level": string | null }],
  "experience": [{
    "company": string,
    "role": string,
    "startDate": string | null,
    "endDate": string | null,
    "description": string | null
  }],
  "education": [{
    "institution": string,
    "degree": string | null,
    "field": string | null,
    "startDate": string | null,
    "endDate": string | null
  }]
}

Rules:
- Preserve chronology (most recent experience first).
- Incorporate the CONTEXT into summary / experience bullets when relevant.
- Keep descriptions concise (bullet-style, newline separated with "-" or "•").
- Prefer the profile hint for name/contact when resume JSON lacks them.
- ATS: plain text only — no tables, columns, icons, or special layout language.
- Use standard section content that maps to Summary / Experience / Skills / Education.
- Include measurable outcomes in bullets when supported by context or current resume.

PROFILE HINT:
"""
${profile || '(none)'}
"""

CURRENT RESUME JSON:
"""
${currentJson}
"""

CONTEXT TO APPLY:
"""
${clippedContext}
"""`;
}
