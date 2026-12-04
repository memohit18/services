import {
  applySkipFeedback,
  feedbackHardRejectReasons,
  parseFeedbackSignals,
} from './feedback-signals.util';

describe('feedback-signals.util', () => {
  it('learns location avoid tokens and salary floor', () => {
    const withLocation = applySkipFeedback({
      existing: null,
      reason: 'location',
      jobPostingId: 'job-1',
      locationText: 'Bengaluru, India',
      companyName: 'Acme',
    });
    expect(withLocation.avoidLocations).toEqual(
      expect.arrayContaining(['Bengaluru', 'India']),
    );

    const withPay = applySkipFeedback({
      existing: withLocation,
      reason: 'low_pay',
      jobPostingId: 'job-2',
      salaryMax: 18,
      salaryMin: 14,
    });
    expect(withPay.minSalaryFloor).toBe(18);
    expect(withPay.recent).toHaveLength(2);
  });

  it('hard-rejects learned location and salary floor', () => {
    const signals = parseFeedbackSignals({
      avoidLocations: ['Berlin'],
      avoidNotes: [],
      minSalaryFloor: 40,
      recent: [],
    });

    expect(
      feedbackHardRejectReasons({
        signals,
        locationHaystack: 'remote · berlin timezone',
        descriptionHaystack: 'backend engineer',
        salaryMax: 35,
      }),
    ).toEqual(
      expect.arrayContaining([
        'feedback_avoid_location:Berlin',
        'feedback_salary_below_learned_floor',
      ]),
    );
  });
});
