import { Injectable } from '@nestjs/common';
import { SafeFetchService } from './http-safe-fetch';
import type {
  ConnectorSyncContext,
  ConnectorSyncResult,
  DiscoveredListing,
  JobSourceConnector,
} from './connector.types';

type AshbyJob = {
  id?: string;
  title?: string;
  jobUrl?: string;
  applyUrl?: string;
  location?: string;
  descriptionHtml?: string;
  descriptionPlain?: string;
};

type AshbyPayload = {
  jobs?: AshbyJob[];
};

@Injectable()
export class AshbyConnector implements JobSourceConnector {
  readonly key = 'ashby';

  constructor(private readonly safeFetch: SafeFetchService) {}

  async sync(ctx: ConnectorSyncContext): Promise<ConnectorSyncResult> {
    const boardName = String(ctx.configJson?.boardName ?? '').trim();
    if (!boardName) {
      return { pagesFetched: 0, listings: [] };
    }

    // Public Ashby job board JSON endpoint pattern.
    const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(boardName)}`;
    const payload = await this.safeFetch.getJson<AshbyPayload>(url);
    const jobs = payload.jobs ?? [];

    const listings: DiscoveredListing[] = jobs.map((job) => ({
      externalId: String(job.id ?? job.jobUrl ?? job.title),
      title: job.title || 'Untitled role',
      companyName: String(ctx.configJson?.companyName ?? boardName),
      locationText: job.location ?? null,
      descriptionText:
        job.descriptionPlain || stripHtml(job.descriptionHtml ?? ''),
      applyUrl: job.applyUrl ?? job.jobUrl ?? null,
      sourceUrl: job.jobUrl ?? job.applyUrl ?? null,
      employmentType: 'full_time',
      remoteClass: null,
      payload: job as unknown as Record<string, unknown>,
    }));

    return {
      pagesFetched: 1,
      listings,
    };
  }
}

function stripHtml(value: string) {
  return value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}
