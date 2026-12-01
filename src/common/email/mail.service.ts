import {
  Injectable,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly resend: Resend | null;

  constructor(private readonly config: ConfigService) {
    const apiKey = this.config.get<string>('resend.apiKey');
    this.resend = apiKey ? new Resend(apiKey) : null;
  }

  isConfigured(): boolean {
    return Boolean(
      this.resend && this.config.get<string>('resend.from'),
    );
  }

  async sendTransactional(input: {
    to: string;
    subject: string;
    text: string;
    replyTo?: string | null;
    html?: string | null;
  }): Promise<{ id: string; from: string }> {
    if (!this.resend) {
      throw new ServiceUnavailableException(
        'Email service is not configured (RESEND_API_KEY)',
      );
    }

    const from =
      this.config.get<string>('resend.from') ?? 'onboarding@resend.dev';

    try {
      const { data, error } = await this.resend.emails.send({
        from,
        to: input.to,
        subject: input.subject,
        text: input.text,
        html: input.html ?? this.textToHtml(input.text),
        ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      });

      if (error) {
        throw new InternalServerErrorException(
          `Failed to send email: ${error.message}`,
        );
      }

      return {
        id: data?.id ?? 'unknown',
        from,
      };
    } catch (error) {
      if (
        error instanceof InternalServerErrorException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      const message =
        error instanceof Error ? error.message : 'Failed to send email';
      this.logger.warn(`Resend send failed: ${message}`);
      throw new InternalServerErrorException('Failed to send email');
    }
  }

  private textToHtml(text: string): string {
    const escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return `<pre style="font-family:ui-sans-serif,system-ui,sans-serif;white-space:pre-wrap;line-height:1.5">${escaped}</pre>`;
  }
}
