import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type ApolloOrgEnrichment = {
  id?: string;
  name?: string;
  primary_domain?: string;
  estimated_num_employees?: number | null;
};

export type ApolloPeopleSearchResult = {
  totalEntries: number;
  peopleSample: Array<{
    id?: string;
    name?: string;
    title?: string;
  }>;
};

export class ApolloAccessError extends Error {
  constructor(
    message: string,
    readonly code: 'plan' | 'scope' | 'auth' | 'upstream',
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApolloAccessError';
  }
}

/** Default person_titles by department — mirrored in desktop `apolloMapping`. */
export const APOLLO_DEPARTMENT_TITLES: Record<string, string[]> = {
  engineering: [
    'software engineer',
    'backend engineer',
    'frontend engineer',
    'full stack engineer',
    'platform engineer',
    'devops engineer',
  ],
  product: ['product manager', 'product owner'],
  design: ['product designer', 'ux designer', 'ui designer'],
  data: ['data scientist', 'data engineer', 'analytics engineer'],
  security: ['security engineer', 'appsec', 'infosec'],
  talent: ['recruiter', 'talent acquisition', 'people partner'],
  unknown: ['engineer', 'manager'],
};

@Injectable()
export class ApolloClient {
  private readonly logger = new Logger(ApolloClient.name);
  private readonly baseUrl = 'https://api.apollo.io/api/v1';
  /** Runtime override from Discovery Manual import (process lifetime). */
  private runtimeApiKey = '';

  constructor(private readonly config: ConfigService) {}

  isConfigured() {
    return Boolean(this.getApiKey());
  }

  /** Prefer dialog/runtime key, then config / env. Always sent as x-api-key. */
  setRuntimeApiKey(apiKey: string) {
    this.runtimeApiKey = apiKey.trim();
  }

  private getApiKey() {
    if (this.runtimeApiKey) return this.runtimeApiKey;
    const nested = this.config.get<string>('apollo.apiKey')?.trim();
    if (nested) return nested;
    return process.env.APOLLO_API_KEY?.trim() || '';
  }

  /**
   * Apollo docs require the key in the `x-api-key` header.
   * Query-string `api_key` is rejected / deprecated — never send it that way.
   */
  private headers() {
    return {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      'x-api-key': this.getApiKey(),
    };
  }

  async healthCheck(): Promise<{ healthy: boolean; isLoggedIn: boolean }> {
    const response = await fetch(`${this.baseUrl}/auth/health`, {
      method: 'GET',
      headers: this.headers(),
    });
    const json = (await response.json().catch(() => ({}))) as {
      healthy?: boolean;
      is_logged_in?: boolean;
    };
    if (!response.ok) {
      throw new ApolloAccessError(
        `Apollo auth/health failed (${response.status})`,
        'auth',
        response.status,
      );
    }
    return {
      healthy: Boolean(json.healthy),
      isLoggedIn: Boolean(json.is_logged_in),
    };
  }

  private async parseError(response: Response): Promise<never> {
    const text = await response.text().catch(() => '');
    let message = text.slice(0, 280);
    try {
      const json = JSON.parse(text) as { error?: string; message?: string };
      message = json.error || json.message || message;
    } catch {
      // keep raw text
    }

    const lower = message.toLowerCase();
    if (response.status === 403 && lower.includes('free plan')) {
      throw new ApolloAccessError(message, 'plan', response.status);
    }
    if (
      response.status === 403 &&
      (lower.includes('not authorized') || lower.includes('configured scope'))
    ) {
      throw new ApolloAccessError(message, 'scope', response.status);
    }
    if (response.status === 401 || response.status === 403) {
      throw new ApolloAccessError(message, 'auth', response.status);
    }
    throw new ApolloAccessError(message, 'upstream', response.status);
  }

  async enrichOrganization(input: {
    name?: string | null;
    domain?: string | null;
  }): Promise<ApolloOrgEnrichment | null> {
    const params = new URLSearchParams();
    if (input.domain?.trim()) {
      params.set('domain', input.domain.trim().replace(/^www\./i, ''));
    }
    if (input.name?.trim()) {
      params.set('name', input.name.trim());
    }
    if (![...params.keys()].length) return null;

    const response = await fetch(
      `${this.baseUrl}/organizations/enrich?${params.toString()}`,
      {
        method: 'GET',
        headers: this.headers(),
      },
    );

    if (!response.ok) {
      await this.parseError(response);
    }

    const json = (await response.json()) as {
      organization?: ApolloOrgEnrichment | null;
    };
    return json.organization ?? null;
  }

  async searchPeopleCoverage(input: {
    companyName: string;
    domain?: string | null;
    department: string;
  }): Promise<ApolloPeopleSearchResult> {
    const titles =
      APOLLO_DEPARTMENT_TITLES[input.department] ??
      APOLLO_DEPARTMENT_TITLES.unknown;
    const body: Record<string, unknown> = {
      page: 1,
      per_page: 10,
      person_titles: titles,
      include_similar_titles: true,
    };

    const domain = input.domain?.trim().replace(/^www\./i, '');
    if (domain) {
      body.q_organization_domains_list = [domain];
    } else if (input.companyName.trim()) {
      body.q_keywords = input.companyName.trim();
    }

    const response = await fetch(`${this.baseUrl}/mixed_people/api_search`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      await this.parseError(response);
    }

    const json = (await response.json()) as {
      total_entries?: number;
      people?: Array<{
        id?: string;
        name?: string;
        title?: string;
      }>;
    };

    const people = Array.isArray(json.people) ? json.people : [];
    this.logger.log(
      `Apollo people search department=${input.department} total=${json.total_entries ?? people.length}`,
    );

    return {
      totalEntries: Number(json.total_entries ?? people.length) || 0,
      peopleSample: people.slice(0, 5).map((person) => ({
        id: person.id,
        name: person.name,
        title: person.title,
      })),
    };
  }
}
