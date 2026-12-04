import { Injectable } from '@nestjs/common';
import { htmlToPlainText } from '../../common/utils/html-to-plain-text';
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
      throw new Error(
        'Greenhouse boardToken is missing. Edit the source and set the board token (boards.greenhouse.io/<token>).',
      );
    }

    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(boardToken)}/jobs?content=true`;
    const payload = await this.safeFetch.getJson<GreenhousePayload>(url);
    const jobs = payload.jobs ?? [];

    const companyName = String(
      ctx.configJson?.companyName ?? boardToken,
    ).trim();
    const listings: DiscoveredListing[] = jobs
      .map((job) => ({
        externalId: String(job.id),
        title: (job.title || '').trim() || 'Untitled role',
        companyName,
        locationText: job.location?.name ?? null,
        descriptionText: htmlToPlainText(job.content ?? ''),
        applyUrl: job.absolute_url ?? null,
        sourceUrl: job.absolute_url ?? null,
        employmentType: 'full_time' as const,
        remoteClass: null,
        payload: job as unknown as Record<string, unknown>,
      }))
      .filter((job) => Boolean(job.applyUrl || job.sourceUrl));

    return {
      pagesFetched: 1,
      listings,
    };
  }
}
