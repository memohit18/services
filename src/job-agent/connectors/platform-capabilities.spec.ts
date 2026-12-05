import {
  discoverablePlatformKeys,
  getPlatformCapabilities,
  platformSupports,
  platformSupportsJobSync,
} from './platform-capabilities';

describe('platform capabilities', () => {
  it('marks ATS boards as public_api syncable', () => {
    expect(platformSupports('greenhouse', 'public_api')).toBe(true);
    expect(platformSupportsJobSync('greenhouse')).toBe(true);
  });

  it('marks LinkedIn/Naukri/Indeed as extension+email without public_api', () => {
    expect(getPlatformCapabilities('linkedin')).toEqual(
      expect.arrayContaining(['extension_ingest', 'email_alerts']),
    );
    expect(platformSupports('linkedin', 'public_api')).toBe(false);
    expect(platformSupportsJobSync('linkedin')).toBe(true); // via email_alerts
  });

  it('marks Instahyre as extension-only (no sync until email/parser)', () => {
    expect(platformSupportsJobSync('instahyre')).toBe(false);
    expect(platformSupports('instahyre', 'extension_ingest')).toBe(true);
  });

  it('hides adzuna and manual from discoverable list', () => {
    const keys = discoverablePlatformKeys();
    expect(keys).not.toContain('adzuna');
    expect(keys).not.toContain('manual');
    expect(keys).toEqual(
      expect.arrayContaining([
        'greenhouse',
        'lever',
        'ashby',
        'gmail_alerts',
        'linkedin',
        'naukri',
        'instahyre',
        'indeed',
      ]),
    );
  });
});
