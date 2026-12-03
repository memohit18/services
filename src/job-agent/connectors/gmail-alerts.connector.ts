import { Injectable, Logger } from '@nestjs/common';
import { GmailService } from '../../outreach/gmail.service';
import { parseJobAlertMessages } from './gmail-alerts.parser';
import type {
  ConnectorSyncContext,
  ConnectorSyncResult,
  JobSourceConnector,
} from './connector.types';

@Injectable()
export class GmailAlertsConnector implements JobSourceConnector {
  readonly key = 'gmail_alerts';
  private readonly logger = new Logger(GmailAlertsConnector.name);

  constructor(private readonly gmail: GmailService) {}

  async sync(ctx: ConnectorSyncContext): Promise<ConnectorSyncResult> {
    const maxMessages = Number(ctx.configJson?.maxMessages ?? 20);
    const query =
      typeof ctx.configJson?.query === 'string'
        ? ctx.configJson.query
        : undefined;

    const messages = await this.gmail.listDiscoveryMessages(ctx.userId, {
      query,
      maxResults: maxMessages,
    });

    const listings = parseJobAlertMessages(messages);
    this.logger.log(
      `gmail_alerts sync user=${ctx.userId} messages=${messages.length} listings=${listings.length}`,
    );

    return {
      pagesFetched: messages.length > 0 ? 1 : 0,
      listings,
    };
  }
}
