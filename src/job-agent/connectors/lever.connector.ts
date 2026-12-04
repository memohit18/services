import { Injectable } from '@nestjs/common';
import { htmlToPlainText } from '../../common/utils/html-to-plain-text';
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
      throw new Error(
        'Lever site is missing. Edit the source and set the Lever site slug.',
      );
    }

    const url = `https://api.lever.co/v0/postings/${encodeURIComponent(site)}?mode=json`;
    const jobs = await this.safeFetch.getJson<LeverJob[]>(url);

    const listings: DiscoveredListing[] = (Array.isArray(jobs) ? jobs : []).map(
      (job) => ({
        externalId: String(job.id ?? job.hostedUrl ?? job.text),
        title: job.text || 'Untitled role',
        companyName: String(ctx.configJson?.companyName ?? site),
        locationText: job.categories?.location ?? null,
        descriptionText: htmlToPlainText(
          job.descriptionPlain || job.description || '',
        ),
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
