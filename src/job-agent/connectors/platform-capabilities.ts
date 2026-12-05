/**
 * Platform capability model (Phase 1).
 * Code is source of truth for what each platform key may do;
 * DB seeds mirror these for Discovery UI.
 */
export const PLATFORM_CAPABILITIES = [
  'public_api',
  'email_alerts',
  'extension_ingest',
  'supervised_browser',
  'people_intel',
  'messaging',
  'apply',
] as const;

export type PlatformCapability = (typeof PLATFORM_CAPABILITIES)[number];

export type PlatformCapabilityProfile = {
  key: string;
  /** When false, hide from Discovery connect list (e.g. retired Adzuna). */
  discoverable: boolean;
  capabilities: readonly PlatformCapability[];
};

/** Sync via ja.discover is only valid when public_api or email_alerts is set AND a connector exists. */
export const PLATFORM_CAPABILITY_PROFILES: Record<
  string,
  PlatformCapabilityProfile
> = {
  manual: {
    key: 'manual',
    discoverable: false,
    capabilities: ['extension_ingest'],
  },
  greenhouse: {
    key: 'greenhouse',
    discoverable: true,
    capabilities: ['public_api'],
  },
  lever: {
    key: 'lever',
    discoverable: true,
    capabilities: ['public_api'],
  },
  ashby: {
    key: 'ashby',
    discoverable: true,
    capabilities: ['public_api'],
  },
  gmail_alerts: {
    key: 'gmail_alerts',
    discoverable: true,
    capabilities: ['email_alerts'],
  },
  linkedin: {
    key: 'linkedin',
    discoverable: true,
    capabilities: ['extension_ingest', 'email_alerts'],
  },
  naukri: {
    key: 'naukri',
    discoverable: true,
    capabilities: ['extension_ingest', 'email_alerts'],
  },
  instahyre: {
    key: 'instahyre',
    discoverable: true,
    capabilities: ['extension_ingest'],
  },
  indeed: {
    key: 'indeed',
    discoverable: true,
    capabilities: ['extension_ingest', 'email_alerts'],
  },
  /** Retired — no connector; keep seed row inactive. */
  adzuna: {
    key: 'adzuna',
    discoverable: false,
    capabilities: [],
  },
};

export function getPlatformCapabilities(
  key: string,
): readonly PlatformCapability[] {
  return PLATFORM_CAPABILITY_PROFILES[key]?.capabilities ?? [];
}

export function platformSupports(
  key: string,
  capability: PlatformCapability,
): boolean {
  return getPlatformCapabilities(key).includes(capability);
}

/** Platforms that may appear in Discovery “Add a source”. */
export function discoverablePlatformKeys(): string[] {
  return Object.values(PLATFORM_CAPABILITY_PROFILES)
    .filter((p) => p.discoverable)
    .map((p) => p.key);
}

/** True when Sync / ja.discover is a valid user action for this key. */
export function platformSupportsJobSync(key: string): boolean {
  return (
    platformSupports(key, 'public_api') ||
    platformSupports(key, 'email_alerts')
  );
}
