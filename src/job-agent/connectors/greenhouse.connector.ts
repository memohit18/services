import { Injectable } from '@nestjs/common';
import { SafeFetchService } from './http-safe-fetch';
import type {
  ConnectorSyncContext,
  ConnectorSyncResult,
  DiscoveredListing,
  JobSourceConnector,
} from './connector.types';

type GreenhouseJob = {
  id: number | string;
  title?: string;
  absolute_url?: string;
  location?: { name?: string };
  content?: string;
  updated_at?: string;
};

type GreenhousePayload = {
  jobs?: GreenhouseJob[];
};

@Injectable()
export class GreenhouseConnector implements JobSourceConnector {
  readonly key = 'greenhouse';

  constructor(private readonly safeFetch: SafeFetchService) {}

  async sync(ctx: ConnectorSyncContext): Promise<ConnectorSyncResult> {
    const boardToken = String(ctx.configJson?.boardToken ?? '').trim();
    if (!boardToken) {
      return { pagesFetched: 0, listings: [] };
    }

    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(boardToken)}/jobs?content=true`;
    const payload = await this.safeFetch.getJson<GreenhousePayload>(url);
    const jobs = payload.jobs ?? [];

    const listings: DiscoveredListing[] = jobs.map((job) => ({
      externalId: String(job.id),
      title: job.title || 'Untitled role',
      companyName: String(ctx.configJson?.companyName ?? boardToken),
      locationText: job.location?.name ?? null,
      descriptionText: stripHtml(job.content ?? ''),
      applyUrl: job.absolute_url ?? null,
      sourceUrl: job.absolute_url ?? null,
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
