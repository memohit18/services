import { Injectable } from '@nestjs/common';
import { SafeFetchService } from './http-safe-fetch';
import type {
  ConnectorSyncContext,
  ConnectorSyncResult,
  DiscoveredListing,
  JobSourceConnector,
} from './connector.types';

type LeverJob = {
  id?: string;
  text?: string;
  hostedUrl?: string;
  applyUrl?: string;
  categories?: { location?: string; commitment?: string };
  descriptionPlain?: string;
  description?: string;
};

@Injectable()
export class LeverConnector implements JobSourceConnector {
  readonly key = 'lever';

  constructor(private readonly safeFetch: SafeFetchService) {}

  async sync(ctx: ConnectorSyncContext): Promise<ConnectorSyncResult> {
    const site = String(ctx.configJson?.site ?? '').trim();
    if (!site) {
      return { pagesFetched: 0, listings: [] };
    }

    const url = `https://api.lever.co/v0/postings/${encodeURIComponent(site)}?mode=json`;
    const jobs = await this.safeFetch.getJson<LeverJob[]>(url);

    const listings: DiscoveredListing[] = (Array.isArray(jobs) ? jobs : []).map(
      (job) => ({
        externalId: String(job.id ?? job.hostedUrl ?? job.text),
        title: job.text || 'Untitled role',
        companyName: String(ctx.configJson?.companyName ?? site),
        locationText: job.categories?.location ?? null,
        descriptionText: job.descriptionPlain || stripHtml(job.description ?? ''),
        applyUrl: job.applyUrl ?? job.hostedUrl ?? null,
        sourceUrl: job.hostedUrl ?? job.applyUrl ?? null,
        employmentType: job.categories?.commitment ?? 'full_time',
        remoteClass: null,
        payload: job as unknown as Record<string, unknown>,
      }),
    );

    return {
      pagesFetched: 1,
      listings,
    };
  }
}

function stripHtml(value: string) {
  return value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}
