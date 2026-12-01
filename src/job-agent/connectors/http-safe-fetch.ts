import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isIP } from 'net';
import { lookup } from 'dns/promises';

@Injectable()
export class SafeFetchService {
  constructor(private readonly configService: ConfigService) {}

  async getJson<T = unknown>(url: string): Promise<T> {
    await this.assertSafeUrl(url);

    const timeoutMs =
      this.configService.get<number>('jobAgent.safeFetchTimeoutMs') ?? 15_000;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ThinkTankJobAgent/1.0',
        },
        redirect: 'follow',
      });

      if (!response.ok) {
        throw new Error(`Fetch failed (${response.status}) for ${url}`);
      }

      return (await response.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Follow redirects safely and return the final URL (for apply-channel resolve).
   * Does not download response bodies beyond headers when possible.
   */
  async resolveFinalUrl(url: string): Promise<{
    inputUrl: string;
    finalUrl: string;
    status: number;
  }> {
    await this.assertSafeUrl(url);

    const timeoutMs =
      this.configService.get<number>('jobAgent.safeFetchTimeoutMs') ?? 15_000;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'HEAD',
          signal: controller.signal,
          headers: { 'User-Agent': 'ThinkTankJobAgent/1.0' },
          redirect: 'follow',
        });
        if (response.status === 405 || response.status === 403) {
          response = await fetch(url, {
            method: 'GET',
            signal: controller.signal,
            headers: { 'User-Agent': 'ThinkTankJobAgent/1.0' },
            redirect: 'follow',
          });
        }
      } catch {
        response = await fetch(url, {
          method: 'GET',
          signal: controller.signal,
          headers: { 'User-Agent': 'ThinkTankJobAgent/1.0' },
          redirect: 'follow',
        });
      }

      const finalUrl = response.url || url;
      await this.assertSafeUrl(finalUrl);

      return {
        inputUrl: url,
        finalUrl,
        status: response.status,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async assertSafeUrl(rawUrl: string) {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error('Invalid URL');
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Only http/https URLs are allowed');
    }

    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname === 'metadata.google.internal'
    ) {
      throw new Error('Blocked hostname');
    }

    const ipVersion = isIP(hostname);
    if (ipVersion && this.isPrivateIp(hostname)) {
      throw new Error('Blocked private IP');
    }

    if (!ipVersion) {
      const records = await lookup(hostname, { all: true });
      for (const record of records) {
        if (this.isPrivateIp(record.address)) {
          throw new Error('Blocked private DNS resolution');
        }
      }
    }
  }

  private isPrivateIp(ip: string) {
    if (ip === '::1') return true;
    if (ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) {
      return true;
    }

    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) {
      return false;
    }

    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
}
