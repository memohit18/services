import {
  isJobFeedFeedbackVisible,
  jobFeedFeedbackWhere,
} from './job-feed-filter.util';

describe('isJobFeedFeedbackVisible', () => {
  it('includes matches with null feedback (never explored / never dismissed)', () => {
    expect(isJobFeedFeedbackVisible(null)).toBe(true);
    expect(isJobFeedFeedbackVisible(undefined)).toBe(true);
  });

  it('includes pending and applied feedback', () => {
    expect(isJobFeedFeedbackVisible('pending')).toBe(true);
    expect(isJobFeedFeedbackVisible('applied')).toBe(true);
  });

  it('excludes dismissed feedback', () => {
    expect(isJobFeedFeedbackVisible('dismissed')).toBe(false);
  });
});

describe('jobFeedFeedbackWhere', () => {
  it('uses OR null | not dismissed (never NOT-equals alone)', () => {
    const where = jobFeedFeedbackWhere();
    expect(where).toEqual({
      OR: [{ feedbackStatus: null }, { feedbackStatus: { not: 'dismissed' } }],
    });
    expect(where).not.toHaveProperty('NOT');
  });
});
