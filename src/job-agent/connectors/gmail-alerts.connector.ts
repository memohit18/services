import { Injectable, Logger } from '@nestjs/common';
import { GmailService } from '../../outreach/gmail.service';
import { parseJobAlertMessages } from './gmail-alerts.parser';
import type {
  ConnectorSyncContext,
  ConnectorSyncResult,
  JobSourceConnector,
} from './connector.types';

const DEFAULT_LOOKBACK_DAYS = 3;
const DEFAULT_MAX_MESSAGES = 40;

@Injectable()
export class GmailAlertsConnector implements JobSourceConnector {
  readonly key = 'gmail_alerts';
  private readonly logger = new Logger(GmailAlertsConnector.name);

  constructor(private readonly gmail: GmailService) {}

  async sync(ctx: ConnectorSyncContext): Promise<ConnectorSyncResult> {
    const maxMessages = Number(
      ctx.configJson?.maxMessages ?? DEFAULT_MAX_MESSAGES,
    );
    const lookbackDays = Math.min(
      Math.max(
        Number(ctx.configJson?.lookbackDays ?? DEFAULT_LOOKBACK_DAYS) ||
          DEFAULT_LOOKBACK_DAYS,
        1,
      ),
      30,
    );
    const query =
      typeof ctx.configJson?.query === 'string'
        ? ctx.configJson.query
        : undefined;

    const messages = await this.gmail.listDiscoveryMessages(ctx.userId, {
      query,
      maxResults: maxMessages,
      lookbackDays,
    });

    const listings = parseJobAlertMessages(messages);
    this.logger.log(
      `gmail_alerts sync user=${ctx.userId} lookbackDays=${lookbackDays} messages=${messages.length} listings=${listings.length}`,
    );

    return {
      pagesFetched: messages.length > 0 ? 1 : 0,
      listings,
    };
  }
}
