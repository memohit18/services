export type SalaryTargetMode =
  | 'preference'
  | 'expected'
  | 'current'
  | 'none';

export type SalaryTarget = {
  /** Hard floor used for reject / score (after margin). */
  floor: number | null;
  /** Soft ceiling (expected max + margin, or prefs max). */
  ceiling: number | null;
  /** Raw expected / preference min before margin. */
  targetMin: number | null;
  targetMax: number | null;
  mode: SalaryTargetMode;
  /** Fractional margin applied when expected CTC is used (e.g. 0.1 = 10%). */
  margin: number;
};

const EXPECTED_CTC_MARGIN = 0.1;

function positive(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

/**
 * Resolve salary floor/ceiling from prefs + profile CTC.
 * - Prefs minSalary wins when set.
 * - Else expectedMin/Max with ±10% margin.
 * - Else current CTC as floor (same or above only).
 * - Learned feedback floor always raises the floor.
 */
export function resolveSalaryTarget(input: {
  preferenceMinSalary?: number | null;
  preferenceMaxSalary?: number | null;
  currentCtc?: number | null;
  expectedMinCtc?: number | null;
  expectedMaxCtc?: number | null;
  feedbackMinSalaryFloor?: number | null;
}): SalaryTarget {
  const prefMin = positive(input.preferenceMinSalary);
  const prefMax = positive(input.preferenceMaxSalary);
  const expectedMin = positive(input.expectedMinCtc);
  const expectedMax = positive(input.expectedMaxCtc);
  const current = positive(input.currentCtc);
  const signalFloor = positive(input.feedbackMinSalaryFloor);

  let floor: number | null = null;
  let ceiling: number | null = null;
  let targetMin: number | null = null;
  let targetMax: number | null = null;
  let mode: SalaryTargetMode = 'none';
  let margin = 0;

  if (prefMin != null) {
    mode = 'preference';
    targetMin = prefMin;
    targetMax = prefMax;
    floor = prefMin;
    ceiling = prefMax;
  } else if (expectedMin != null) {
    mode = 'expected';
    margin = EXPECTED_CTC_MARGIN;
    targetMin = expectedMin;
    targetMax = expectedMax;
    floor = expectedMin * (1 - margin);
    ceiling =
      expectedMax != null ? expectedMax * (1 + margin) : null;
  } else if (current != null) {
    mode = 'current';
    targetMin = current;
    floor = current;
  }

  if (signalFloor != null) {
    floor = Math.max(floor ?? 0, signalFloor);
  }

  return { floor, ceiling, targetMin, targetMax, mode, margin };
}

export function scoreSalaryAgainstTarget(input: {
  target: SalaryTarget;
  salaryMin?: number | null;
  salaryMax?: number | null;
}): { salaryScore: number; hardReject: boolean; reason?: string } {
  const { target, salaryMin, salaryMax } = input;
  const hasJobSalary = salaryMin != null || salaryMax != null;

  if (target.floor == null) {
    return {
      salaryScore: hasJobSalary ? 75 : 50,
      hardReject: false,
    };
  }

  if (!hasJobSalary) {
    // Unknown pay: keep in feed but don't boost.
    return { salaryScore: 45, hardReject: false };
  }

  const top = salaryMax ?? salaryMin!;
  const bottom = salaryMin ?? salaryMax!;

  if (top < target.floor) {
    return {
      salaryScore: 10,
      hardReject: true,
      reason:
        target.mode === 'current'
          ? 'salary_below_current_ctc'
          : target.mode === 'expected'
            ? 'salary_below_expected_ctc'
            : 'salary_below_min',
    };
  }

  if (target.ceiling != null && bottom > target.ceiling) {
    // Above band — still workable, mild penalty.
    return { salaryScore: 55, hardReject: false };
  }

  if (target.mode === 'expected' && target.targetMin != null) {
    // Inside expected band (with margin) scores highest.
    const mid = (bottom + top) / 2;
    const ideal = target.targetMax != null
      ? (target.targetMin + target.targetMax) / 2
      : target.targetMin;
    const span = Math.max(
      target.targetMax != null
        ? target.targetMax - target.targetMin
        : target.targetMin * target.margin || target.targetMin * 0.1,
      1,
    );
    const distance = Math.abs(mid - ideal) / span;
    const salaryScore = Math.max(60, Math.round(95 - distance * 35));
    return { salaryScore, hardReject: false };
  }

  // Same or over current / prefs floor.
  return { salaryScore: 85, hardReject: false };
}
