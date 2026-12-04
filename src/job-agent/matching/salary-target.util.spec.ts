import {
  resolveSalaryTarget,
  scoreSalaryAgainstTarget,
} from './salary-target.util';

describe('salary-target.util', () => {
  it('uses current CTC as floor when expected is missing', () => {
    const target = resolveSalaryTarget({ currentCtc: 20 });
    expect(target.mode).toBe('current');
    expect(target.floor).toBe(20);

    expect(
      scoreSalaryAgainstTarget({
        target,
        salaryMin: 18,
        salaryMax: 19,
      }).hardReject,
    ).toBe(true);

    expect(
      scoreSalaryAgainstTarget({
        target,
        salaryMin: 20,
        salaryMax: 24,
      }),
    ).toMatchObject({ hardReject: false, salaryScore: 85 });
  });

  it('applies 10% margin around expected CTC', () => {
    const target = resolveSalaryTarget({
      expectedMinCtc: 30,
      expectedMaxCtc: 40,
    });
    expect(target.mode).toBe('expected');
    expect(target.floor).toBeCloseTo(27);
    expect(target.ceiling).toBeCloseTo(44);

    expect(
      scoreSalaryAgainstTarget({
        target,
        salaryMin: 25,
        salaryMax: 26,
      }).hardReject,
    ).toBe(true);

    const inside = scoreSalaryAgainstTarget({
      target,
      salaryMin: 32,
      salaryMax: 36,
    });
    expect(inside.hardReject).toBe(false);
    expect(inside.salaryScore).toBeGreaterThanOrEqual(60);
  });

  it('lets preference min override profile CTC', () => {
    const target = resolveSalaryTarget({
      preferenceMinSalary: 25,
      currentCtc: 18,
      expectedMinCtc: 22,
    });
    expect(target.mode).toBe('preference');
    expect(target.floor).toBe(25);
  });
});
