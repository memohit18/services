import { gzipSync } from 'zlib';
import type { GmailDiscoveryMessage } from '../../outreach/gmail.service';
import {
  alertJobKey,
  parseAlertJobRef,
  unwrapAlertRedirect,
} from './gmail-alerts.boards';
import { isUsableJobTitle } from './gmail-alerts.quality';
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

/** Indeed `cts.indeed.com/v3/<gzip+base64url JSON>/<sig>` link for a target URL. */
function indeedCts(target: string): string {
  const blob = gzipSync(
    Buffer.from(JSON.stringify({ u: target, m: { clickType: 'viewjob' } })),
  )
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `https://cts.indeed.com/v3/${blob}/sig123`;
}

describe('redirect unwrapping', () => {
  it('decodes Indeed cts links to the jk job', () => {
    const link = indeedCts(
      'https://in.indeed.com/rc/clk?jk=c08051c68889cc1c&from=x',
    );
    expect(unwrapAlertRedirect(link)).toContain('jk=c08051c68889cc1c');
    expect(alertJobKey(link)).toBe('indeed:c08051c68889cc1c');
  });

  it('decodes ESP /CL0/ click links (Instahyre)', () => {
    const link =
      'https://click4.instahyre.com/CL0/https:%2F%2Fwww.instahyre.com%2Fjob-487872-ml-engineer-at-codefeast-work-from-home%2F%3Furl_auth_token=REDACTED/1/0109-abc/sig=';
    expect(alertJobKey(link)).toBe('instahyre:487872');
  });

  it('leaves non-job redirects alone', () => {
    const feedback = indeedCts(
      'https://match.indeed.com/invitations/match-rating/1?tk=x',
    );
    expect(parseAlertJobRef(feedback)).toBeNull();
  });
});

describe('alert chrome is never a title', () => {
  it.each([
    'Security Advice',
    'block this recruiter from searching your resume.',
    'Keep your Indeed profile up to date',
    'Indeed Job Alert',
    '21 new backend developer vacancies',
    'JOHN DOE',
    'Hiring for Foreign MNC',
  ])('%s', (text) => {
    expect(isUsableJobTitle(text)).toBe(false);
  });

  it.each([
    'Node js developer',
    'Forward Deployed Engineer',
    'Senior Software Engineer - MERN / MEAN',
    'Full-Stack Programmer',
  ])('keeps %s', (text) => {
    expect(isUsableJobTitle(text)).toBe(true);
  });
});

/** Layouts below are trimmed from real alert emails (Dec 2026), anonymised. */
describe('real alert layouts', () => {
  it('Indeed digest: skips the header, reads "Company - Place" locations', () => {
    const listings = parseJobAlertMessages([
      msg(
        'ra1',
        'Indeed <donotreply@jobalert.indeed.com>',
        'Senior Full Stack Developer at Wobot.ai. 20 more backend developer jobs',
        [
          '21 new backend developer vacancies',
          'Senior Full Stack Developer',
          'Wobot.ai - Remote',
          'Easily apply',
          '1 day ago',
          'https://in.indeed.com/rc/clk/dl?jk=65453e796dc4d096&from=ja&qd=REDACTED',
          'Node js developer',
          'Xeroadss Pvt Ltd - Pune District, Maharashtra',
          '₹8,00,000 - ₹20,00,000 a year',
          'Easily apply',
          'The ideal candidate should have strong expertise in Node.js, JavaScript, Express.js, REST APIs.',
          '1 day ago',
          'https://in.indeed.com/rc/clk/dl?jk=e76dec0a344a2088&from=ja&qd=REDACTED',
          'Forward Deployed Engineer - AI Driven & Product Engineer | Bengaluru',
          'Mr Med - Indiranagar, Bengaluru, Karnataka',
          '₹1,30,000 - ₹1,50,000 a month',
          'https://in.indeed.com/rc/clk/dl?jk=7c8284f8ab007037&from=ja&qd=REDACTED',
        ],
      ),
    ]);

    expect(
      listings.map((l) => [l.title, l.companyName, l.locationText]),
    ).toEqual([
      ['Senior Full Stack Developer', 'Wobot.ai', 'Remote'],
      ['Node js developer', 'Xeroadss Pvt Ltd', 'Pune District, Maharashtra'],
      [
        'Forward Deployed Engineer - AI Driven & Product Engineer | Bengaluru',
        'Mr Med',
        'Indiranagar, Bengaluru, Karnataka',
      ],
    ]);
  });

  it('Indeed match email: one job behind cts links, footer links ignored', () => {
    const listings = parseJobAlertMessages([
      msg(
        'ra2',
        'Indeed <donotreply@match.indeed.com>',
        'Senior Full Stack Developer @ Moyo Innovations',
        [
          'Hi ALEX,',
          'With your full stack development experience you could be a strong match for this role.',
          'Senior Full Stack Developer',
          'Moyo Innovations',
          'Remote',
          'Salary: Up to ₹45,00,000 a year',
          'Job type: Permanent, Full-time',
          `View job: ${indeedCts('https://in.indeed.com/rc/clk?jk=c08051c68889cc1c&from=x')}`,
          'Do you want to get more jobs like this?',
          `Yes: ${indeedCts('https://match.indeed.com/invitations/match-rating/3?tk=x')}`,
          'Keep your Indeed profile up to date',
          'JOHN DOE',
          `Edit profile: ${indeedCts('https://profile.indeed.com/?from=x')}`,
        ],
      ),
    ]);

    expect(listings).toHaveLength(1);
    expect(listings[0]).toMatchObject({
      title: 'Senior Full Stack Developer',
      companyName: 'Moyo Innovations',
      locationText: 'Remote',
      remoteClass: 'remote',
      employmentType: 'full_time',
      externalId: 'gmail:indeed:c08051c68889cc1c',
      applyUrl: 'https://in.indeed.com/viewjob?jk=c08051c68889cc1c',
    });
    expect(listings[0].descriptionText).not.toMatch(/accountId|JOHN DOE/);
  });

  it('Instahyre single-job email: subject gives title, company, location', () => {
    const listings = parseJobAlertMessages([
      msg(
        'ra3',
        'Instahyre <noreply@instahyre.com>',
        'Job | ML Engineer at Codefeast (Work From Home)',
        [
          '96',
          'https://click4.instahyre.com/CL0/https:%2F%2Fwww.instahyre.com/1/0109-abc/sig=',
          'Hey Alex,',
          'Codefeast has just posted a ML Engineer job. You look like a good fit for the position based on your Instahyre profile.',
          'ML Engineer Codefeast Work From Home Apply here',
          'https://click4.instahyre.com/CL0/https:%2F%2Fwww.instahyre.com%2Fjob-487872-ml-engineer-at-codefeast-work-from-home%2F%3Furl_auth_token=REDACTED/1/0109-abc/sig=',
          'Codefeast is an IT services company that provides outsourced developers to startups and enterprises.',
          'Thanks,',
          'The Instahyre Team',
          'Click here if you want to unsubscribe from this notification',
          'https://click4.instahyre.com/CL0/https:%2F%2Fwww.instahyre.com%2Fcandidate%2Fsettings%2F/1/0109-abc/sig=',
        ],
      ),
    ]);

    expect(listings).toHaveLength(1);
    expect(listings[0]).toMatchObject({
      title: 'ML Engineer',
      companyName: 'Codefeast',
      locationText: 'Work From Home',
      remoteClass: 'remote',
      externalId: 'gmail:instahyre:487872',
    });
    expect(validateListingForFeed(listings[0]).ok).toBe(true);
  });

  it('Naukri recruiter invite: "Hiring for" company, safety links ignored', () => {
    const listings = parseJobAlertMessages([
      msg(
        'ra4',
        'Naukri <recruiter@naukri.com>',
        '✉️ Job | Full Stack Software Engineer (Remote) in Foreign MNC based in Bengaluru',
        [
          'https://www.naukri.com?utm_campaign=broadcast_rmj&utm_source=naukriLogo',
          'Get app',
          "Alex, you're invited to apply to this job",
          'Hiring for Foreign MNC',
          'Posted by Igniwa',
          'Full Stack Software Engineer',
          'Bengaluru',
          '5 - 10 years',
          'Not Disclosed',
          'Remote',
          'Python, React.Js, Javascript, Node, Typescript',
          'Apply now',
          'http://my.naukri.com/AL/ResdexRMJMail/alid/{}/redirectParam/applyBroadcastMail?xz=1_0_66&f=021226809225&mid=021226809225',
          'Job description',
          'block this recruiter from searching your resume.',
          'https://www.naukri.com/imposter/report-fake-job-recruiter',
          'Security Advice',
          'https://company.naukri.com/landing-page/fakejobtrend/new/index.html',
        ],
      ),
    ]);

    expect(listings).toHaveLength(1);
    expect(listings[0]).toMatchObject({
      title: 'Full Stack Software Engineer',
      companyName: 'Foreign MNC',
      locationText: 'Bengaluru',
      remoteClass: 'remote',
      externalId: 'gmail:naukri:rmj:021226809225',
    });
    expect(listings[0].descriptionText).toMatch(/Experience: 5 - 10 years/);
    expect(validateListingForFeed(listings[0]).ok).toBe(true);
  });
});
