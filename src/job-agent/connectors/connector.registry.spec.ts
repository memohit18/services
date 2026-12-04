import { ConnectorRegistry } from './connector.registry';
import { AshbyConnector } from './ashby.connector';
import { GmailAlertsConnector } from './gmail-alerts.connector';
import { GreenhouseConnector } from './greenhouse.connector';
import { LeverConnector } from './lever.connector';
import { ManualConnector } from './manual.connector';

describe('ConnectorRegistry', () => {
  it('registers the Phase 0 job sources only (no Adzuna / LinkedIn stubs yet)', () => {
    const registry = new ConnectorRegistry(
      { key: 'manual' } as ManualConnector,
      { key: 'greenhouse' } as GreenhouseConnector,
      { key: 'lever' } as LeverConnector,
      { key: 'ashby' } as AshbyConnector,
      { key: 'gmail_alerts' } as GmailAlertsConnector,
    );
    registry.onModuleInit();
    expect(registry.listKeys().sort()).toEqual(
      ['ashby', 'gmail_alerts', 'greenhouse', 'lever', 'manual'].sort(),
    );
  });
});
