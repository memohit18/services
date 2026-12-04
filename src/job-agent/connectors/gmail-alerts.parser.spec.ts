import { isDigestAggregateTitle } from './gmail-alerts.digest';
import { parseJobAlertMessages } from './gmail-alerts.parser';
import {
  isCtaOrChromeText,
  isGarbageJobTitle,
  isUsableJobTitle,
  titleFromJobSlug,
} from './gmail-alerts.quality';

describe('gmail-alerts digest handling', () => {
  it('detects weekly / list aggregate titles', () => {
    expect(
      isDigestAggregateTitle(
        'Your Top Job matches of the week - From Jobtogether',
      ),
    ).toBe(true);
    expect(isDigestAggregateTitle('5 new jobs for you')).toBe(true);
    expect(
      isDigestAggregateTitle(
        'New jobs: Full Stack Developer at Steinn Labs and 1 more jobs',
      ),
    ).toBe(true);
    expect(isDigestAggregateTitle('Senior Backend Engineer at Acme')).toBe(
      false,
    );
  });

  it('detects opaque tracking-token and CTA titles', () => {
    expect(isGarbageJobTitle('9AcanJPI We4Uz6qlhXDgixNsgk=473')).toBe(true);
    expect(isGarbageJobTitle('Learn More')).toBe(true);
    expect(isCtaOrChromeText('Click here to unsubscribe')).toBe(true);
    expect(isCtaOrChromeText('Manage email preferences')).toBe(true);
    expect(isCtaOrChromeText('Hi')).toBe(true);
    expect(isUsableJobTitle('Senior Backend Engineer at Stripe')).toBe(true);
    expect(isGarbageJobTitle('Senior Backend Engineer at Stripe')).toBe(false);
  });

  it('derives Wellfound slug titles correctly', () => {
    expect(titleFromJobSlug('5149742-full-stack-developer')).toBe(
      'Full Stack Developer',
    );
  });

  it('does not create a subject-only card for weekly digests without links', () => {
    const listings = parseJobAlertMessages([
      {
        id: 'm1',
        threadId: null,
        subject: 'Your Top Job matches of the week - From Jobtogether',
        from: 'alerts@jobtogether.com',
        snippet: 'India Remote roles this week',
        bodyText: 'Here are your top matches this week. No links embedded.',
        internalDate: Date.now(),
      },
    ]);
    expect(listings).toHaveLength(0);
  });

  it('expands digest emails into individual job listings from body links', () => {
    const listings = parseJobAlertMessages([
      {
        id: 'm2',
        threadId: null,
        subject: 'Your Top Job matches of the week - From Jobtogether',
        from: 'alerts@jobtogether.com',
        snippet: 'Top matches this week',
        bodyText: [
          'Senior Backend Engineer at Stripe',
          'India Remote · Full-time',
          'https://jobtogether.com/jobs/stripe-senior-backend',
          '',
          'Product Designer at Figma',
          'Remote · Full-time',
          'https://jobtogether.com/jobs/figma-product-designer',
          '',
          'https://jobtogether.com/unsubscribe?x=1',
        ].join('\n'),
        internalDate: Date.now(),
      },
    ]);

    expect(listings.length).toBeGreaterThanOrEqual(2);
    expect(listings.every((item) => item.applyUrl)).toBe(true);
    expect(
      listings.every((item) => !isDigestAggregateTitle(item.title)),
    ).toBe(true);
    expect(listings.map((item) => item.title).join(' ')).toMatch(
      /Engineer|Designer|Backend|Product/i,
    );
  });

  it('skips opaque click-tracker URLs that would become garbage titles', () => {
    const listings = parseJobAlertMessages([
      {
        id: 'm5',
        threadId: null,
        subject: 'Your Top Job matches of the week - From Jobtogether',
        from: 'alerts@jobtogether.com',
        snippet: 'India Remote',
        bodyText: [
          'https://jobtogether.com/r/9AcanJPIWe4Uz6qlhXDgixNsgk=/473',
          'https://jobtogether.com/r/bRh24rKPIfmxKwZsmSek6lgnVQ=/473',
          'https://click.jobtogether.com/c/N5jHz2ZNPAjAuyHfvrTLfGji1w=473',
        ].join('\n'),
        internalDate: Date.now(),
      },
    ]);
    expect(listings).toHaveLength(0);
  });

  it('rejects seniority-only broken titles', () => {
    expect(isGarbageJobTitle('Senior')).toBe(true);
    expect(isUsableJobTitle('Senior')).toBe(false);
    expect(isUsableJobTitle('Senior Backend Engineer')).toBe(true);
  });

  it('splits Wellfound photo-list digests into separate validated jobs with source URLs', () => {
    const listings = parseJobAlertMessages([
      {
        id: 'm9',
        threadId: null,
        subject: 'New jobs: Full Stack Developer at Steinn Labs and 1 more jobs',
        from: 'jobs@wellfound.com',
        snippet: "Hi Mohit! I've found 2 new jobs that might interest you!",
        bodyText: [
          "Hi Mohit! I've found 2 new jobs that might interest you!",
          'Ready to Interview Open to offers Closed to Offers',
          'Full Stack Developer',
          'Steinn Labs / 11-50 Employees',
          '₹5L—₹13L | Remote only, India | 3 years of exp | Full-time',
          'Actively Hiring',
          'Learn More',
          'https://wellfound.com/jobs/5149742-full-stack-developer?from=email',
          'Senior Backend Engineer - Java',
          'LearnTube.ai (backed by Google) / 11-50 Employees',
          '₹25L—₹35L | Onsite or remote, Mumbai, Remote (India) | 3 years of exp | Full-time',
          'Learn More',
          'https://wellfound.com/jobs/5149801-senior-backend-engineer-java?from=email',
          'Not finding what you had in mind? Try updating your preferences',
          'unsubscribe',
          'manage email preferences',
          'https://wellfound.com/unsubscribe',
        ].join('\n'),
        internalDate: Date.now(),
      },
    ]);

    expect(listings.length).toBe(2);
    expect(listings.map((item) => item.title)).toEqual(
      expect.arrayContaining([
        'Full Stack Developer',
        expect.stringMatching(/Senior Backend Engineer/i),
      ]),
    );
    expect(listings.map((item) => item.companyName)).toEqual(
      expect.arrayContaining(['Steinn Labs', expect.stringMatching(/LearnTube/i)]),
    );
    expect(listings.every((item) => item.applyUrl?.includes('wellfound.com/jobs/'))).toBe(
      true,
    );
    expect(listings.every((item) => item.descriptionText?.includes('Apply:'))).toBe(
      true,
    );
    expect(
      listings.every(
        (item) =>
          !/Ready to Interview|unsubscribe|Hi Mohit/i.test(
            item.descriptionText || '',
          ),
      ),
    ).toBe(true);
    expect(listings.some((item) => item.remoteClass === 'remote')).toBe(true);
  });

  it('names Wellfound invite jobs from the URL slug, not Learn More CTA', () => {
    const listings = parseJobAlertMessages([
      {
        id: 'm6',
        threadId: null,
        subject: 'New role on Wellfound',
        from: 'jobs@wellfound.com',
        snippet: 'Hi — a company invited you to view a role',
        bodyText: [
          'Hi,',
          'Learn More',
          'https://wellfound.com/jobs/5149742-full-stack-developer?from=email',
          'Remote (India',
          'Full-time',
          'Click here to unsubscribe',
          'Manage email preferences',
          'https://wellfound.com/unsubscribe',
        ].join('\n'),
        internalDate: Date.now(),
      },
    ]);

    expect(listings).toHaveLength(1);
    expect(listings[0].title).toBe('Full Stack Developer');
    expect(listings[0].applyUrl).toContain(
      'wellfound.com/jobs/5149742-full-stack-developer',
    );
    expect(listings[0].companyName.toLowerCase()).not.toBe('hi');
    expect(listings[0].locationText).toMatch(/Remote \(India\)/i);
    expect(listings[0].remoteClass).toBe('remote');
    expect(listings[0].employmentType).toBe('full_time');
    expect(listings[0].descriptionText).toMatch(/Full Stack Developer/i);
    expect(listings[0].descriptionText).toMatch(/Work model: remote/i);
  });

  it('dynamically extracts Greenhouse / Lever / Ashby invite jobs', () => {
    const listings = parseJobAlertMessages([
      {
        id: 'm8',
        threadId: null,
        subject: 'New jobs for you',
        from: 'noreply@greenhouse-mail.io',
        snippet: 'Recommended roles',
        bodyText: [
          'Staff Platform Engineer at Linear',
          'Remote · Full-time',
          'https://boards.greenhouse.io/linear/jobs/999-staff-platform-engineer',
          'Backend Engineer at Notion',
          'India Remote',
          'https://jobs.lever.co/notion/backend-engineer-abc',
          'Product Designer',
          'https://jobs.ashbyhq.com/figma/product-designer-role',
        ].join('\n'),
        internalDate: Date.now(),
      },
    ]);

    expect(listings.length).toBeGreaterThanOrEqual(2);
    expect(
      listings.every(
        (item) =>
          isUsableJobTitle(item.title) &&
          !isCtaOrChromeText(item.title) &&
          Boolean(item.applyUrl),
      ),
    ).toBe(true);
    expect(listings.some((item) => /Engineer|Designer/i.test(item.title))).toBe(
      true,
    );
    expect(
      listings.some(
        (item) =>
          item.remoteClass === 'remote' ||
          /remote/i.test(item.locationText || ''),
      ),
    ).toBe(true);
  });

  it('keeps a normal single-job alert title from the subject', () => {
    const listings = parseJobAlertMessages([
      {
        id: 'm3',
        threadId: null,
        subject: 'Senior Platform Engineer at Notion',
        from: 'jobalerts-noreply@linkedin.com',
        snippet: 'New role matching your alert',
        bodyText:
          'Apply now https://www.linkedin.com/jobs/view/1234567890',
        internalDate: Date.now(),
      },
    ]);

    expect(listings).toHaveLength(1);
    expect(listings[0].title).toMatch(/Senior Platform Engineer/i);
    expect(listings[0].companyName).toMatch(/Notion/i);
    expect(listings[0].applyUrl).toContain('linkedin.com/jobs');
  });

  it('extracts href URLs from HTML-ish digest bodies via preserved links', () => {
    const listings = parseJobAlertMessages([
      {
        id: 'm4',
        threadId: null,
        subject: 'Weekly job digest',
        from: 'hello@jobtogether.com',
        snippet: 'Jobs of the week',
        bodyText:
          'Staff Engineer at Linear Remote https://boards.greenhouse.io/linear/jobs/999 Staff Designer at Notion https://jobs.ashbyhq.com/notion/abc',
        internalDate: Date.now(),
      },
    ]);

    expect(listings.length).toBe(2);
    expect(listings[0].applyUrl).toContain('greenhouse.io');
    expect(listings[1].applyUrl).toContain('ashbyhq.com');
  });

  it('ignores preference-only emails', () => {
    const listings = parseJobAlertMessages([
      {
        id: 'm7',
        threadId: null,
        subject: 'Manage email preferences',
        from: 'noreply@wellfound.com',
        snippet: 'Click here to unsubscribe',
        bodyText:
          'Manage email preferences https://wellfound.com/unsubscribe',
        internalDate: Date.now(),
      },
    ]);
    expect(listings).toHaveLength(0);
  });
});
