import type { GmailDiscoveryMessage } from '../../outreach/gmail.service';
import { alertJobKey, parseAlertJobRef } from './gmail-alerts.boards';
import { parseJobAlertMessages } from './gmail-alerts.parser';
import { validateListingForFeed } from './gmail-alerts.validate';

/**
 * Fixtures modelled on the flattened text `extractBodyText` produces for each
 * board's alert email (plain-text part, or HTML with anchors → label + href).
 */
function msg(
  id: string,
  from: string,
  subject: string,
  lines: string[],
): GmailDiscoveryMessage {
  return {
    id,
    threadId: null,
    subject,
    from,
    snippet: '',
    bodyText: lines.join('\n'),
    internalDate: Date.now(),
  };
}

describe('parseAlertJobRef / alertJobKey', () => {
  it('reads LinkedIn job ids from /comm tracking links', () => {
    const ref = parseAlertJobRef(
      'https://www.linkedin.com/comm/jobs/view/3912345678/?trackingId=abc%3D%3D&refId=x',
    );
    expect(ref).toMatchObject({
      board: 'linkedin',
      key: 'linkedin:3912345678',
      canonicalUrl: 'https://www.linkedin.com/jobs/view/3912345678',
    });
  });

  it('keys Indeed /rc/clk and /viewjob by jk, not path', () => {
    const a = alertJobKey(
      'https://in.indeed.com/rc/clk?jk=4f1c2d3e4a5b6c7d&from=ja',
    );
    const b = alertJobKey(
      'https://in.indeed.com/rc/clk?jk=9a8b7c6d5e4f3a2b&from=ja',
    );
    const c = alertJobKey('https://in.indeed.com/viewjob?jk=4f1c2d3e4a5b6c7d');
    expect(a).toBe('indeed:4f1c2d3e4a5b6c7d');
    expect(a).not.toBe(b);
    expect(a).toBe(c);
  });

  it('reads Naukri and Instahyre ids', () => {
    expect(
      alertJobKey(
        'https://www.naukri.com/job-listings-senior-react-developer-acme-technologies-bengaluru-3-to-6-years-051225012345?src=jobAlert',
      ),
    ).toBe('naukri:051225012345');
    expect(
      alertJobKey(
        'https://www.instahyre.com/job-312345-backend-engineer-at-zeta-bangalore/',
      ),
    ).toBe('instahyre:312345');
  });

  it('falls back to host+path for other boards', () => {
    expect(alertJobKey('https://jobs.lever.co/notion/abc?x=1')).toBe(
      'jobs.lever.co/notion/abc',
    );
  });
});

describe('Phase 3 board alert fixtures', () => {
  it('LinkedIn plain-text alert: title / company / location per job', () => {
    const listings = parseJobAlertMessages([
      msg(
        'li1',
        'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>',
        'Your job alert for backend engineer',
        [
          'Your job alert for backend engineer in India',
          '2 new jobs match your preferences.',
          'Senior Backend Engineer',
          'Razorpay',
          'Bengaluru, Karnataka, India (Remote)',
          'Actively recruiting',
          'View job: https://www.linkedin.com/comm/jobs/view/3912345678/?trackingId=abc%3D%3D&refId=r1',
          '---------------------------------------------------------',
          'Platform Engineer',
          'Postman',
          'India (Remote)',
          '3 company alumni',
          'View job: https://www.linkedin.com/comm/jobs/view/3912399999/?trackingId=def%3D%3D&refId=r2',
          '---------------------------------------------------------',
          'See all jobs: https://www.linkedin.com/comm/jobs/search?keywords=backend',
          'Unsubscribe: https://www.linkedin.com/comm/psettings/email-unsubscribe?x=1',
        ],
      ),
    ]);

    expect(listings).toHaveLength(2);
    expect(listings.map((l) => [l.title, l.companyName])).toEqual([
      ['Senior Backend Engineer', 'Razorpay'],
      ['Platform Engineer', 'Postman'],
    ]);
    expect(listings[0].locationText).toMatch(/Bengaluru.*Remote/);
    expect(listings[0].remoteClass).toBe('remote');
    expect(listings[0].externalId).toBe('gmail:linkedin:3912345678');
    expect(listings[0].applyUrl).toBe(
      'https://www.linkedin.com/jobs/view/3912345678',
    );
    expect(listings.every((l) => validateListingForFeed(l).ok)).toBe(true);
  });

  it('LinkedIn HTML alert: logo link, title anchor, then "Company · Location"', () => {
    const listings = parseJobAlertMessages([
      msg(
        'li2',
        'jobalerts-noreply@linkedin.com',
        'Backend Engineer at Razorpay and 5 more jobs',
        [
          '',
          'https://www.linkedin.com/comm/jobs/view/3912345678/?trackingId=a',
          'Senior Backend Engineer',
          'https://www.linkedin.com/comm/jobs/view/3912345678/?trackingId=b',
          'Razorpay · Bengaluru, Karnataka, India (Remote)',
          'Actively recruiting',
          '',
          'https://www.linkedin.com/comm/jobs/view/3912399999/?trackingId=c',
          'Platform Engineer',
          'https://www.linkedin.com/comm/jobs/view/3912399999/?trackingId=d',
          'Postman · India (Remote)',
        ],
      ),
    ]);

    expect(listings.map((l) => [l.title, l.companyName])).toEqual([
      ['Senior Backend Engineer', 'Razorpay'],
      ['Platform Engineer', 'Postman'],
    ]);
    expect(listings[1].locationText).toBe('India (Remote)');
  });

  it('Naukri alert: body title wins over the slug, company is read', () => {
    const listings = parseJobAlertMessages([
      msg(
        'nk1',
        'Naukri <naukrialerts@naukri.com>',
        'Jobs matching your profile - Naukri.com',
        [
          'Hi Mohit, here are jobs based on your profile',
          'Senior React Developer',
          'Acme Technologies',
          '4.1 ★ 120 Reviews',
          '3-6 Yrs | Not disclosed | Bengaluru, Remote',
          'https://www.naukri.com/job-listings-senior-react-developer-acme-technologies-bengaluru-3-to-6-years-051225012345?src=jobAlert',
          'Node.js Backend Engineer',
          'Zeta Suite',
          '5-8 Yrs | 25-35 Lacs P.A. | Hyderabad',
          'https://www.naukri.com/job-listings-node-js-backend-engineer-zeta-suite-hyderabad-5-to-8-years-051225067890?src=jobAlert',
        ],
      ),
    ]);

    expect(listings.map((l) => [l.title, l.companyName])).toEqual([
      ['Senior React Developer', 'Acme Technologies'],
      ['Node.js Backend Engineer', 'Zeta Suite'],
    ]);
    expect(listings[0].locationText).toMatch(/Bengaluru, Remote/);
    expect(listings[0].externalId).toBe('gmail:naukri:051225012345');
    expect(listings[0].descriptionText).toMatch(/Experience: 3-6 Yrs/);
    expect(listings.every((l) => !/\d+ To \d+ Years/i.test(l.title))).toBe(
      true,
    );
  });

  it('Indeed alert: every /rc/clk job survives and fields stay in place', () => {
    const listings = parseJobAlertMessages([
      msg(
        'in1',
        'Indeed <alert@indeed.com>',
        'Software Engineer jobs in India',
        [
          'Software Engineer',
          'https://in.indeed.com/rc/clk?jk=4f1c2d3e4a5b6c7d&from=ja&tk=1',
          'Acme Labs - Remote',
          '₹10,00,000 - ₹15,00,000 a year',
          'Easily apply',
          'Backend Developer',
          'https://in.indeed.com/rc/clk?jk=9a8b7c6d5e4f3a2b&from=ja&tk=2',
          'Globex India - Pune, Maharashtra',
          'Full-time',
          'Senior Python Developer',
          'https://in.indeed.com/pagead/clk?mo=r&ad=-6NYlbfk&jk=1234abcd5678ef90&from=ja',
          'Initech - Remote',
        ],
      ),
    ]);

    expect(listings).toHaveLength(3);
    expect(
      listings.map((l) => [l.title, l.companyName, l.locationText]),
    ).toEqual([
      ['Software Engineer', 'Acme Labs', 'Remote'],
      ['Backend Developer', 'Globex India', 'Pune, Maharashtra'],
      ['Senior Python Developer', 'Initech', 'Remote'],
    ]);
    expect(new Set(listings.map((l) => l.externalId)).size).toBe(3);
    expect(listings[0].applyUrl).toBe(
      'https://in.indeed.com/viewjob?jk=4f1c2d3e4a5b6c7d',
    );
  });

  it('Instahyre alert: "Title at Company" split, location not a URL', () => {
    const listings = parseJobAlertMessages([
      msg(
        'ih1',
        'Instahyre <jobs@instahyre.com>',
        'New opportunities on Instahyre',
        [
          'Backend Engineer at Zeta',
          'Bangalore · 3-7 years',
          'View job',
          'https://www.instahyre.com/job-312345-backend-engineer-at-zeta-bangalore/?utm_source=email',
          'Frontend Developer at CRED',
          'Remote',
          'https://www.instahyre.com/job-312399-frontend-developer-at-cred-remote/?utm_source=email',
        ],
      ),
    ]);

    expect(listings.map((l) => [l.title, l.companyName])).toEqual([
      ['Backend Engineer', 'Zeta'],
      ['Frontend Developer', 'CRED'],
    ]);
    expect(listings[0].locationText).toBe('Bangalore');
    expect(listings.every((l) => !/https?:/.test(l.locationText ?? ''))).toBe(
      true,
    );
    expect(listings[1].remoteClass).toBe('remote');
  });

  it('dedupes the same job across two alert emails by board job id', () => {
    const listings = parseJobAlertMessages([
      msg('d1', 'alert@indeed.com', 'Software Engineer jobs', [
        'Software Engineer',
        'https://in.indeed.com/rc/clk?jk=4f1c2d3e4a5b6c7d&from=ja',
        'Acme Labs - Remote',
      ]),
      msg('d2', 'alert@indeed.com', 'Software Engineer jobs', [
        'Software Engineer',
        'https://in.indeed.com/viewjob?jk=4f1c2d3e4a5b6c7d&from=ja2',
        'Acme Labs - Remote',
      ]),
    ]);
    expect(listings).toHaveLength(1);
  });
});
