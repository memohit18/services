import { Injectable } from '@nestjs/common';
import type {
  ConnectorSyncContext,
  ConnectorSyncResult,
  JobSourceConnector,
} from './connector.types';

/**
 * Manual connector does not poll an external API.
 * Listings are created via the import endpoint and attached to the manual connection.
 */
@Injectable()
export class ManualConnector implements JobSourceConnector {
  readonly key = 'manual';

  async sync(_ctx: ConnectorSyncContext): Promise<ConnectorSyncResult> {
    return {
      pagesFetched: 0,
      listings: [],
    };
  }
}
