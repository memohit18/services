import { Injectable, OnModuleInit } from '@nestjs/common';
import { AshbyConnector } from './ashby.connector';
import type { JobSourceConnector } from './connector.types';
import { GmailAlertsConnector } from './gmail-alerts.connector';
import { GreenhouseConnector } from './greenhouse.connector';
import { LeverConnector } from './lever.connector';
import { ManualConnector } from './manual.connector';

@Injectable()
export class ConnectorRegistry implements OnModuleInit {
  private readonly connectors = new Map<string, JobSourceConnector>();

  constructor(
    private readonly manualConnector: ManualConnector,
    private readonly greenhouseConnector: GreenhouseConnector,
    private readonly leverConnector: LeverConnector,
    private readonly ashbyConnector: AshbyConnector,
    private readonly gmailAlertsConnector: GmailAlertsConnector,
  ) {}

  onModuleInit() {
    this.register(this.manualConnector);
    this.register(this.greenhouseConnector);
    this.register(this.leverConnector);
    this.register(this.ashbyConnector);
    this.register(this.gmailAlertsConnector);
  }

  register(connector: JobSourceConnector) {
    this.connectors.set(connector.key, connector);
  }

  get(key: string): JobSourceConnector | undefined {
    return this.connectors.get(key);
  }

  listKeys() {
    return [...this.connectors.keys()];
  }
}
