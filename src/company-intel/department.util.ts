const DEPARTMENT_RULES: Array<{ department: string; pattern: RegExp }> = [
  { department: 'engineering', pattern: /\b(software|backend|frontend|fullstack|full[- ]stack|sre|devops|platform|mobile|ios|android|ml|machine learning|data engineer)\b/i },
  { department: 'product', pattern: /\b(product manager|product owner|pm\b)/i },
  { department: 'design', pattern: /\b(product designer|ux|ui designer|design systems)\b/i },
  { department: 'data', pattern: /\b(data scientist|analytics|bi engineer)\b/i },
  { department: 'security', pattern: /\b(security engineer|appsec|infosec)\b/i },
  { department: 'talent', pattern: /\b(recruiter|talent acquisition|people ops|hr business)\b/i },
];

export function classifyDepartment(input: {
  title?: string | null;
  descriptionText?: string | null;
}) {
  const haystack = `${input.title ?? ''} ${input.descriptionText ?? ''}`;
  for (const rule of DEPARTMENT_RULES) {
    if (rule.pattern.test(haystack)) return rule.department;
  }
  return 'unknown';
}

/** Extract publicly listed emails from text. Never invents addresses. */
export function extractEmails(text: string | null | undefined): string[] {
  if (!text) return [];
  const matches = text.match(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
  );
  if (!matches) return [];
  return [...new Set(matches.map((email) => email.toLowerCase()))].filter(
    (email) =>
      !email.endsWith('.png') &&
      !email.endsWith('.jpg') &&
      !email.includes('example.com'),
  );
}

export function inferContactTitle(email: string, text: string) {
  const local = email.split('@')[0] ?? '';
  if (/recruit|talent|hiring/i.test(local) || /recruit|talent|hiring/i.test(text)) {
    return 'Recruiter';
  }
  if (/hr|people/i.test(local)) return 'HR';
  if (/career/i.test(local)) return 'Careers';
  return null;
}
