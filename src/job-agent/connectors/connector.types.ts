export type DiscoveredListing = {
  externalId: string;
  title: string;
  companyName: string;
  locationText?: string | null;
  descriptionText?: string | null;
  applyUrl?: string | null;
  sourceUrl?: string | null;
  employmentType?: string | null;
  remoteClass?: string | null;
  payload: Record<string, unknown>;
};

export type ConnectorSyncContext = {
  connectionId: string;
  userId: string;
  sourceKey: string;
  configJson?: Record<string, unknown> | null;
};

export type ConnectorSyncResult = {
  pagesFetched: number;
  listings: DiscoveredListing[];
};

export interface JobSourceConnector {
  readonly key: string;
  sync(ctx: ConnectorSyncContext): Promise<ConnectorSyncResult>;
}
