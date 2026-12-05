import { detectAlertBoard, PHASE3_JOB_HOST_RE } from './gmail-alerts.boards';

describe('detectAlertBoard', () => {
  it('detects LinkedIn / Naukri / Indeed / Instahyre', () => {
    expect(
      detectAlertBoard({ url: 'https://www.linkedin.com/jobs/view/123' }),
    ).toBe('linkedin');
    expect(
      detectAlertBoard({ url: 'https://www.naukri.com/job-listings-foo' }),
    ).toBe('naukri');
    expect(
      detectAlertBoard({ from: 'noreply@indeedemail.com' }),
    ).toBe('indeed');
    expect(
      detectAlertBoard({ url: 'https://www.instahyre.com/job-12345' }),
    ).toBe('instahyre');
  });

  it('matches Phase 3 hosts', () => {
    expect(PHASE3_JOB_HOST_RE.test('https://www.naukri.com/job-listings-x')).toBe(
      true,
    );
    expect(PHASE3_JOB_HOST_RE.test('https://www.instahyre.com/job-1')).toBe(
      true,
    );
  });
});
