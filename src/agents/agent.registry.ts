import { Injectable } from '@nestjs/common';
import type { AgentDefinition } from './agent.types';

const DEFINITIONS: AgentDefinition[] = [
  {
    key: 'career',
    name: 'Career Agent',
    description: 'Reads career profile/preferences context for planning.',
    responsibilities: ['Load profile readiness', 'Surface preference constraints'],
    capabilities: ['career.read'],
    tools: ['CareerProfileService', 'CareerPreferencesService'],
    inputSchema: { userId: 'string' },
    outputSchema: { profileSummary: 'object' },
    timeoutMs: 15_000,
    maxRetries: 1,
    requiresApprovalFor: [],
  },
  {
    key: 'discovery',
    name: 'Job Discovery Agent',
    description: 'Triggers or reviews job source discovery syncs.',
    responsibilities: ['Enqueue discovery', 'Summarize new listings'],
    capabilities: ['jobs.discover'],
    tools: ['SourcesService', 'BackgroundTasksService'],
    inputSchema: { connectionId: 'string?' },
    outputSchema: { syncTaskId: 'string?' },
    timeoutMs: 60_000,
    maxRetries: 2,
    requiresApprovalFor: [],
  },
  {
    key: 'matching',
    name: 'Job Matching Agent',
    description: 'Scores jobs against profile with hard filters first.',
    responsibilities: ['Match ranked feed', 'Explain scores'],
    capabilities: ['jobs.match'],
    tools: ['MatchingService'],
    inputSchema: { jobPostingId: 'string?' },
    outputSchema: { matches: 'array' },
    timeoutMs: 60_000,
    maxRetries: 1,
    requiresApprovalFor: [],
  },
  {
    key: 'company_research',
    name: 'Company Research Agent',
    description: 'Resolves company intel snapshots for matched employers.',
    responsibilities: ['Refresh company intel', 'Separate employee vs referral counts'],
    capabilities: ['company.research'],
    tools: ['CompanyIntelService'],
    inputSchema: { companyId: 'string?', jobPostingId: 'string?' },
    outputSchema: { intel: 'object' },
    timeoutMs: 60_000,
    maxRetries: 1,
    requiresApprovalFor: [],
  },
  {
    key: 'referral',
    name: 'Referral Discovery Agent',
    description: 'Reads verified referral snapshots only (never invents contacts).',
    responsibilities: ['Surface verified referrals by department'],
    capabilities: ['referral.discover'],
    tools: ['CompanyIntelService'],
    inputSchema: { companyId: 'string' },
    outputSchema: { referrals: 'array' },
    timeoutMs: 30_000,
    maxRetries: 1,
    requiresApprovalFor: [],
  },
  {
    key: 'hr_outreach',
    name: 'HR Outreach Agent',
    description: 'Drafts recruiter outreach; send is approval-gated.',
    responsibilities: ['Draft outreach', 'Request send approval'],
    capabilities: ['outreach.draft', 'outreach.send'],
    tools: ['OutreachService'],
    inputSchema: { jobPostingId: 'string?', contactId: 'string?' },
    outputSchema: { draftId: 'string?' },
    timeoutMs: 60_000,
    maxRetries: 1,
    requiresApprovalFor: ['outreach.send'],
  },
  {
    key: 'resume',
    name: 'Resume Agent',
    description: 'Selects default/tailored resume references from R2-backed Resume rows.',
    responsibilities: ['Attach default resume ref'],
    capabilities: ['resume.read'],
    tools: ['ResumeService'],
    inputSchema: { resumeId: 'string?' },
    outputSchema: { resumeRef: 'object' },
    timeoutMs: 15_000,
    maxRetries: 1,
    requiresApprovalFor: [],
  },
  {
    key: 'application_prepare',
    name: 'Application Preparation Agent',
    description: 'Prepares answers/cover letter + channel resolve; submit is approval-gated.',
    responsibilities: ['Create/prepare application', 'Resolve apply channel'],
    capabilities: ['application.prepare', 'application.submit'],
    tools: ['ApplicationsService', 'ChannelResolveService'],
    inputSchema: { jobPostingId: 'string' },
    outputSchema: { applicationId: 'string?' },
    timeoutMs: 90_000,
    maxRetries: 1,
    requiresApprovalFor: ['application.submit'],
  },
];

@Injectable()
export class AgentRegistry {
  list(): AgentDefinition[] {
    return DEFINITIONS.map((item) => ({ ...item }));
  }

  get(key: string): AgentDefinition | undefined {
    return DEFINITIONS.find((item) => item.key === key);
  }

  assertKnown(keys: string[]) {
    const unknown = keys.filter((key) => !this.get(key));
    if (unknown.length) {
      throw new Error(`Unknown agent keys: ${unknown.join(', ')}`);
    }
  }
}
