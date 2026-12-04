import { buildJobFingerprint } from './fingerprint.util';

describe('buildJobFingerprint', () => {
  it('is stable for the same title/company/apply URL', () => {
    const a = buildJobFingerprint({
      title: 'Senior Software Engineer',
      companyName: 'Airbnb',
      applyUrl: 'https://careers.airbnb.com/positions/123?gh_jid=123',
      remoteClass: 'worldwide',
    });
    const b = buildJobFingerprint({
      title: 'Senior Software Engineer',
      companyName: 'Airbnb',
      applyUrl: 'https://careers.airbnb.com/positions/123?gh_jid=123',
      remoteClass: 'worldwide',
    });
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
  });

  it('differs when company or title changes', () => {
    const base = {
      title: 'Engineer',
      companyName: 'Acme',
      applyUrl: 'https://jobs.example.com/1',
    };
    const otherCompany = buildJobFingerprint({
      ...base,
      companyName: 'Other Co',
    });
    const otherTitle = buildJobFingerprint({
      ...base,
      title: 'Designer',
    });
    expect(buildJobFingerprint(base)).not.toBe(otherCompany);
    expect(buildJobFingerprint(base)).not.toBe(otherTitle);
  });

  it('normalizes host+path so query noise does not always fork fingerprints', () => {
    // Fingerprint uses host+pathname only (query stripped via URL parse).
    const a = buildJobFingerprint({
      title: 'Role',
      companyName: 'Co',
      applyUrl: 'https://boards.greenhouse.io/acme/jobs/1?gh_src=x',
    });
    const b = buildJobFingerprint({
      title: 'Role',
      companyName: 'Co',
      applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    });
    expect(a).toBe(b);
  });
});
