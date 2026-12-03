import {
  classifyEligibility,
  resolveWorkAuthCountries,
} from './eligibility.util';

describe('classifyEligibility', () => {
  const indiaRemote = {
    remoteOnly: true,
    workAuthorizationCountries: ['IN'],
    homeCountry: 'India',
  };

  it('rejects Remote-USA for India auth without visa', () => {
    const result = classifyEligibility({
      ...indiaRemote,
      locationText: 'Remote-USA',
      descriptionText: 'Senior engineer, fully remote in the United States.',
    });
    expect(result.geoEligibility).toBe('ineligible');
    expect(result.visaSponsorship).toBe(false);
  });

  it('keeps US-only remote when visa sponsorship is offered', () => {
    const result = classifyEligibility({
      ...indiaRemote,
      locationText: 'Remote - USA',
      descriptionText:
        'US remote role. We provide visa sponsorship for exceptional candidates.',
    });
    expect(result.geoEligibility).toBe('eligible');
    expect(result.visaSponsorship).toBe(true);
  });

  it('accepts remote India listings', () => {
    const result = classifyEligibility({
      ...indiaRemote,
      locationText: 'Remote - India',
      descriptionText: 'Backend role hiring across Bengaluru and remote India.',
    });
    expect(result.geoEligibility).toBe('eligible');
    expect(result.remoteClass).toBe('country');
  });

  it('accepts work-from-anywhere', () => {
    const result = classifyEligibility({
      ...indiaRemote,
      locationText: 'Remote',
      descriptionText: 'We hire from anywhere. Work from anywhere culture.',
    });
    expect(result.geoEligibility).toBe('eligible');
    expect(result.remoteClass).toBe('worldwide');
  });

  it('rejects unclear remote with no visa', () => {
    const result = classifyEligibility({
      ...indiaRemote,
      locationText: 'Remote',
      descriptionText: 'Looking for a strong full-stack engineer.',
    });
    expect(result.geoEligibility).toBe('ineligible');
  });

  it('keeps unclear remote when visa is listed', () => {
    const result = classifyEligibility({
      ...indiaRemote,
      locationText: null,
      descriptionText: 'Remote engineer. Sponsorship available for the right hire.',
    });
    expect(result.geoEligibility).toBe('eligible');
    expect(result.visaSponsorship).toBe(true);
  });

  it('falls back to profile country when prefs omit work auth', () => {
    const countries = resolveWorkAuthCountries({
      workAuthorizationCountries: [],
      homeCountry: 'India',
      remoteOnly: true,
    });
    expect(countries).toEqual(['IN']);
  });

  it('defaults remote seekers to IN when country forgotten', () => {
    const countries = resolveWorkAuthCountries({
      workAuthorizationCountries: [],
      homeCountry: null,
      remoteOnly: true,
    });
    expect(countries).toEqual(['IN']);
  });
});
