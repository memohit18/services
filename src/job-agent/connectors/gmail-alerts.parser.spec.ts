import { isDigestAggregateTitle } from './gmail-alerts.digest';
import { parseJobAlertMessages } from './gmail-alerts.parser';

describe('gmail-alerts digest handling', () => {
  it('detects weekly / list aggregate titles', () => {
    expect(
      isDigestAggregateTitle(
        'Your Top Job matches of the week - From Jobtogether',
      ),
    ).toBe(true);
    expect(isDigestAggregateTitle('5 new jobs for you')).toBe(true);
    expect(isDigestAggregateTitle('Senior Backend Engineer at Acme')).toBe(
      false,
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
    expect(listings.map((item) => item.title).join(' ')).toMatch(/Engineer|Designer/i);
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
    expect(listings[0].title).toBe('Senior Platform Engineer at Notion');
    expect(listings[0].applyUrl).toContain('linkedin.com/jobs');
  });

  it('extracts href URLs from HTML-ish digest bodies via preserved links', () => {
    // Simulates text after gmail.service href preservation.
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
});
