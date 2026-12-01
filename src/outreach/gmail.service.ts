import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { PrismaService } from '../prisma/prisma.service';
import { decryptSecret, encryptSecret } from './gmail-token.crypto';

const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email',
];

@Injectable()
export class GmailService {
  private readonly logger = new Logger(GmailService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  isConfigured(): boolean {
    return Boolean(
      this.config.get<string>('google.clientId') &&
        this.config.get<string>('google.clientSecret') &&
        this.config.get<string>('gmail.redirectUri') &&
        this.config.get<string>('gmail.tokenEncryptionKey'),
    );
  }

  async getStatus(userId: string) {
    const configured = this.isConfigured();
    const connection = await this.prisma.userGmailConnection.findUnique({
      where: { userId },
      select: {
        email: true,
        status: true,
        scopes: true,
        connectedAt: true,
        updatedAt: true,
        lastError: true,
        tokenExpiresAt: true,
      },
    });
    // Treat recent send errors as still "connected" so the UI can retry
    // without forcing a full OAuth reconnect (e.g. Gmail API just enabled).
    const usable =
      connection?.status === 'connected' || connection?.status === 'error';
    return {
      configured,
      connected: usable,
      connection: connection
        ? {
            email: connection.email,
            status: connection.status,
            scopes: connection.scopes,
            connectedAt: connection.connectedAt,
            updatedAt: connection.updatedAt,
            lastError: connection.lastError,
            tokenExpiresAt: connection.tokenExpiresAt,
          }
        : null,
      missingConfig: configured
        ? []
        : [
            !this.config.get('google.clientId') && 'GOOGLE_CLIENT_ID',
            !this.config.get('google.clientSecret') && 'GOOGLE_CLIENT_SECRET',
            !this.config.get('gmail.redirectUri') && 'GOOGLE_GMAIL_REDIRECT_URI',
            !this.config.get('gmail.tokenEncryptionKey') &&
              'GMAIL_TOKEN_ENCRYPTION_KEY (or JWT_ACCESS_SECRET)',
          ].filter(Boolean),
    };
  }

  createConnectUrl(userId: string): { authUrl: string; configured: boolean } {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Gmail OAuth is not configured — set GOOGLE_CLIENT_ID/SECRET + GOOGLE_GMAIL_REDIRECT_URI',
      );
    }
    const client = this.createOAuthClient();
    const state = this.signState(userId);
    const authUrl = client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: GMAIL_SCOPES,
      state,
      include_granted_scopes: true,
    });
    return { authUrl, configured: true };
  }

  async handleCallback(input: {
    code?: string;
    state?: string;
    error?: string;
  }): Promise<{ redirectUrl: string }> {
    const successBase =
      this.config.get<string>('gmail.successRedirect') ??
      'http://localhost:3000/career/outreach';

    if (input.error) {
      return {
        redirectUrl: this.withQuery(successBase, {
          gmail: 'error',
          reason: input.error,
        }),
      };
    }
    if (!input.code || !input.state) {
      return {
        redirectUrl: this.withQuery(successBase, {
          gmail: 'error',
          reason: 'missing_code_or_state',
        }),
      };
    }

    let userId: string;
    try {
      userId = this.verifyState(input.state);
    } catch {
      return {
        redirectUrl: this.withQuery(successBase, {
          gmail: 'error',
          reason: 'invalid_state',
        }),
      };
    }

    try {
      const client = this.createOAuthClient();
      const { tokens } = await client.getToken(input.code);
      if (!tokens.access_token) {
        throw new Error('Google did not return an access token');
      }

      client.setCredentials(tokens);
      const profile = await client.request<{ email?: string }>({
        url: 'https://www.googleapis.com/oauth2/v2/userinfo',
      });
      const email = profile.data.email;
      if (!email) {
        throw new Error('Google did not return an email for this account');
      }

      const encKey = this.requireEncryptionKey();
      const accessTokenEnc = encryptSecret(tokens.access_token, encKey);
      const refreshTokenEnc = tokens.refresh_token
        ? encryptSecret(tokens.refresh_token, encKey)
        : null;

      const existing = await this.prisma.userGmailConnection.findUnique({
        where: { userId },
      });
      const resolvedRefresh =
        refreshTokenEnc ?? existing?.refreshTokenEnc ?? null;

      await this.prisma.userGmailConnection.upsert({
        where: { userId },
        create: {
          userId,
          email,
          accessTokenEnc,
          refreshTokenEnc: resolvedRefresh,
          tokenExpiresAt: tokens.expiry_date
            ? new Date(tokens.expiry_date)
            : null,
          scopes: (tokens.scope || GMAIL_SCOPES.join(' ')).slice(0, 2000),
          status: 'connected',
          lastError: null,
        },
        update: {
          email,
          accessTokenEnc,
          refreshTokenEnc: resolvedRefresh,
          tokenExpiresAt: tokens.expiry_date
            ? new Date(tokens.expiry_date)
            : null,
          scopes: (tokens.scope || GMAIL_SCOPES.join(' ')).slice(0, 2000),
          status: 'connected',
          lastError: null,
          connectedAt: new Date(),
        },
      });

      return {
        redirectUrl: this.withQuery(successBase, {
          gmail: 'connected',
          email,
        }),
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Gmail connect failed';
      const googlePayload =
        error &&
        typeof error === 'object' &&
        'response' in error &&
        error.response &&
        typeof error.response === 'object' &&
        'data' in error.response
          ? (error.response as { data?: { error?: string; error_description?: string } })
              .data
          : undefined;
      const googleCode = googlePayload?.error;
      const reason =
        googleCode === 'invalid_client'
          ? 'invalid_google_client_secret'
          : googleCode === 'redirect_uri_mismatch'
            ? 'redirect_uri_mismatch'
            : googleCode === 'invalid_grant'
              ? 'invalid_or_expired_code'
              : 'token_exchange_failed';
      this.logger.warn(
        `Gmail callback failed for ${userId}: ${message}` +
          (googlePayload?.error_description
            ? ` (${googlePayload.error_description})`
            : ''),
      );
      return {
        redirectUrl: this.withQuery(successBase, {
          gmail: 'error',
          reason,
        }),
      };
    }
  }

  async disconnect(userId: string) {
    await this.prisma.userGmailConnection.deleteMany({ where: { userId } });
    return { disconnected: true };
  }

  async sendEmail(input: {
    userId: string;
    to: string;
    subject: string;
    body: string;
  }): Promise<{ messageId: string; from: string }> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException('Gmail OAuth is not configured');
    }

    const connection = await this.prisma.userGmailConnection.findUnique({
      where: { userId: input.userId },
    });
    if (
      !connection?.accessTokenEnc ||
      (connection.status !== 'connected' && connection.status !== 'error')
    ) {
      throw new BadRequestException(
        'Connect Gmail first so outreach can send from your address',
      );
    }

    const encKey = this.requireEncryptionKey();
    const client = this.createOAuthClient();
    const accessToken = decryptSecret(connection.accessTokenEnc, encKey);
    const refreshToken = connection.refreshTokenEnc
      ? decryptSecret(connection.refreshTokenEnc, encKey)
      : undefined;

    client.setCredentials({
      access_token: accessToken,
      refresh_token: refreshToken,
      expiry_date: connection.tokenExpiresAt?.getTime(),
    });

    client.on('tokens', (tokens) => {
      void this.persistRefreshedTokens(input.userId, tokens).catch((error) => {
        this.logger.warn(
          `Failed to persist refreshed Gmail tokens: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
    });

    const raw = [
      `To: ${input.to}`,
      `From: ${connection.email}`,
      `Subject: ${this.encodeSubject(input.subject)}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      input.body,
    ].join('\r\n');

    const encoded = Buffer.from(raw)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    try {
      const response = await client.request<{ id?: string }>({
        url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
        method: 'POST',
        data: { raw: encoded },
      });
      await this.prisma.userGmailConnection.update({
        where: { userId: input.userId },
        data: { status: 'connected', lastError: null },
      });
      return {
        messageId: response.data.id || 'unknown',
        from: connection.email,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Gmail send failed';
      await this.prisma.userGmailConnection.update({
        where: { userId: input.userId },
        data: { status: 'error', lastError: message },
      });
      throw new BadRequestException(`Gmail send failed: ${message}`);
    }
  }

  /** Dev/validation helper — send a short test message from the connected Gmail. */
  async sendTestEmail(userId: string, to: string) {
    const status = await this.getStatus(userId);
    if (!status.connected || !status.connection?.email) {
      throw new BadRequestException('Connect Gmail before sending a test email');
    }
    const sent = await this.sendEmail({
      userId,
      to,
      subject: 'Veyron outreach test — Gmail send-as-you',
      body: [
        'This is a Veyron Job Agent test email.',
        '',
        `Sent via Gmail API after OAuth connect.`,
        `Connected mailbox (From): ${status.connection.email}`,
        `To: ${to}`,
        `Time (UTC): ${new Date().toISOString()}`,
        '',
        'If From matches your Gmail, send-as-you is working.',
      ].join('\n'),
    });
    return {
      ...sent,
      to,
      connectedEmail: status.connection.email,
    };
  }

  private async persistRefreshedTokens(
    userId: string,
    tokens: {
      access_token?: string | null;
      refresh_token?: string | null;
      expiry_date?: number | null;
      scope?: string | null;
    },
  ) {
    if (!tokens.access_token) return;
    const encKey = this.requireEncryptionKey();
    const existing = await this.prisma.userGmailConnection.findUnique({
      where: { userId },
    });
    if (!existing) return;

    await this.prisma.userGmailConnection.update({
      where: { userId },
      data: {
        accessTokenEnc: encryptSecret(tokens.access_token, encKey),
        refreshTokenEnc: tokens.refresh_token
          ? encryptSecret(tokens.refresh_token, encKey)
          : existing.refreshTokenEnc,
        tokenExpiresAt: tokens.expiry_date
          ? new Date(tokens.expiry_date)
          : existing.tokenExpiresAt,
        scopes: tokens.scope || existing.scopes,
        status: 'connected',
        lastError: null,
      },
    });
  }

  private createOAuthClient() {
    const clientId = this.config.get<string>('google.clientId');
    const clientSecret = this.config.get<string>('google.clientSecret');
    const redirectUri = this.config.get<string>('gmail.redirectUri');
    if (!clientId || !clientSecret || !redirectUri) {
      throw new ServiceUnavailableException('Gmail OAuth is not configured');
    }
    return new OAuth2Client(clientId, clientSecret, redirectUri);
  }

  private requireEncryptionKey() {
    const key = this.config.get<string>('gmail.tokenEncryptionKey');
    if (!key) {
      throw new ServiceUnavailableException(
        'GMAIL_TOKEN_ENCRYPTION_KEY (or JWT_ACCESS_SECRET) is required',
      );
    }
    return key;
  }

  private signState(userId: string): string {
    const secret = this.requireEncryptionKey();
    const exp = Date.now() + 15 * 60 * 1000;
    const payload = Buffer.from(
      JSON.stringify({ userId, exp }),
      'utf8',
    ).toString('base64url');
    const sig = createHmac('sha256', secret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  private verifyState(state: string): string {
    const secret = this.requireEncryptionKey();
    const [payload, sig] = state.split('.');
    if (!payload || !sig) {
      throw new BadRequestException('Invalid OAuth state');
    }
    const expected = createHmac('sha256', secret)
      .update(payload)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new BadRequestException('Invalid OAuth state signature');
    }
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as { userId?: string; exp?: number };
    if (!parsed.userId || !parsed.exp || Date.now() > parsed.exp) {
      throw new BadRequestException('OAuth state expired');
    }
    return parsed.userId;
  }

  private encodeSubject(subject: string): string {
    if (/^[\x20-\x7E]*$/.test(subject)) return subject;
    return `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
  }

  private withQuery(base: string, params: Record<string, string>): string {
    const url = new URL(base);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    return url.toString();
  }
}
