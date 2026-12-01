import { Injectable, Logger } from '@nestjs/common';
import { SafeFetchService } from '../connectors/http-safe-fetch';

export type ApplicationChannelKind =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'workday'
  | 'native'
  | 'custom'
  | 'unsupported';

export type ChannelCapabilities = {
  canPrepare: boolean;
  canSubmitApi: boolean;
  canAutomateBrowser: boolean;
  requiresManual: boolean;
};

export type ResolvedChannel = {
  channelKind: ApplicationChannelKind;
  capabilities: ChannelCapabilities;
  inputUrl: string | null;
  resolvedApplyUrl: string | null;
  httpStatus: number | null;
  notes: string[];
};

const CAPABILITIES: Record<ApplicationChannelKind, ChannelCapabilities> = {
  greenhouse: {
    canPrepare: true,
    canSubmitApi: false,
    canAutomateBrowser: false,
    requiresManual: true,
  },
  lever: {
    canPrepare: true,
    canSubmitApi: false,
    canAutomateBrowser: false,
    requiresManual: true,
  },
  ashby: {
    canPrepare: true,
    canSubmitApi: false,
    canAutomateBrowser: false,
    requiresManual: true,
  },
  workday: {
    canPrepare: true,
    canSubmitApi: false,
    canAutomateBrowser: false,
    requiresManual: true,
  },
  native: {
    canPrepare: true,
    canSubmitApi: false,
    canAutomateBrowser: false,
    requiresManual: true,
  },
  custom: {
    canPrepare: true,
    canSubmitApi: false,
    canAutomateBrowser: false,
    requiresManual: true,
  },
  unsupported: {
    canPrepare: true,
    canSubmitApi: false,
    canAutomateBrowser: false,
    requiresManual: true,
  },
};

@Injectable()
export class ChannelResolveService {
  private readonly logger = new Logger(ChannelResolveService.name);

  constructor(private readonly safeFetch: SafeFetchService) {}

  classifyUrl(url: string | null | undefined): ApplicationChannelKind {
    if (!url?.trim()) return 'unsupported';
    let host = '';
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return 'unsupported';
    }

    if (
      host.includes('greenhouse.io') ||
      host.includes('boards.greenhouse') ||
      host.includes('grnh.se')
    ) {
      return 'greenhouse';
    }
    if (host.includes('lever.co') || host.includes('jobs.lever')) {
      return 'lever';
    }
    if (host.includes('ashbyhq.com') || host.includes('jobs.ashby')) {
      return 'ashby';
    }
    if (host.includes('myworkdayjobs.com') || host.includes('workday.com')) {
      return 'workday';
    }
    if (host.includes('linkedin.com') || host.includes('indeed.com')) {
      return 'unsupported';
    }
    return 'custom';
  }

  capabilitiesFor(kind: ApplicationChannelKind): ChannelCapabilities {
    return CAPABILITIES[kind];
  }

  async resolve(applyUrl: string | null | undefined): Promise<ResolvedChannel> {
    const notes: string[] = [];
    if (!applyUrl?.trim()) {
      return {
        channelKind: 'unsupported',
        capabilities: this.capabilitiesFor('unsupported'),
        inputUrl: null,
        resolvedApplyUrl: null,
        httpStatus: null,
        notes: ['No apply URL on job posting'],
      };
    }

    const inputUrl = applyUrl.trim();
    let resolvedApplyUrl = inputUrl;
    let httpStatus: number | null = null;

    try {
      const resolved = await this.safeFetch.resolveFinalUrl(inputUrl);
      resolvedApplyUrl = resolved.finalUrl;
      httpStatus = resolved.status;
      if (resolved.finalUrl !== inputUrl) {
        notes.push('Followed redirects to final apply URL');
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'URL resolve failed';
      this.logger.warn(`Channel resolve fetch failed: ${message}`);
      notes.push(`Could not follow redirects (${message}); classified input URL`);
    }

    const channelKind = this.classifyUrl(resolvedApplyUrl);
    if (channelKind === 'unsupported') {
      notes.push('Channel marked unsupported for automated submit in MVP');
    } else {
      notes.push(`Classified as ${channelKind}; prepare+approve only (no auto-submit)`);
    }

    return {
      channelKind,
      capabilities: this.capabilitiesFor(channelKind),
      inputUrl,
      resolvedApplyUrl,
      httpStatus,
      notes,
    };
  }
}
