import {
  aggregateDailyCheckin,
  startOfLocalCalendarDay,
} from './daily-aggregator.engine';

describe('aggregateDailyCheckin', () => {
  it('sums hydration and derives meal compliance', () => {
    const result = aggregateDailyCheckin({
      mealLogs: [
        {
          mealPlanItemId: null,
          mealType: 'breakfast',
          status: 'completed',
          actualCalories: 400,
          actualProtein: 30,
        },
        {
          mealPlanItemId: null,
          mealType: 'lunch',
          status: 'skipped',
          actualCalories: null,
          actualProtein: null,
        },
        {
          mealPlanItemId: null,
          mealType: 'snack',
          status: 'replaced',
          actualCalories: 350,
          actualProtein: 25,
        },
      ],
      plannedMeals: [],
      hydrationLogs: [{ amountMl: 250 }, { amountMl: 500 }],
      workoutSessions: [{ status: 'completed' }],
      progressLogs: [{ weightKg: 78.5, notes: 'good day' }],
      dietPlanId: 'diet-1',
      workoutPlanId: 'workout-1',
    });

    expect(result.waterIntakeMl).toBe(750);
    expect(result.mealsCompleted).toBe(2);
    expect(result.mealsSkipped).toBe(1);
    expect(result.dietCompliance).toBe(67);
    expect(result.caloriesConsumed).toBe(750);
    expect(result.proteinConsumed).toBe(55);
    expect(result.workoutCompleted).toBe(true);
    expect(result.weightKg).toBe(78.5);
    expect(result.notes).toBe('good day');
    expect(result.dietPlanId).toBe('diet-1');
  });

  it('gives no workout credit for a running or unfinished session', () => {
    const result = aggregateDailyCheckin({
      mealLogs: [],
      plannedMeals: [],
      hydrationLogs: [],
      workoutSessions: [{ status: 'partial' }, { status: 'in_progress' }],
      progressLogs: [],
      dietPlanId: null,
      workoutPlanId: null,
    });
    expect(result.workoutCompleted).toBe(false);
  });

  it('marks workout incomplete when only skipped sessions exist', () => {
    const result = aggregateDailyCheckin({
      mealLogs: [],
      plannedMeals: [],
      hydrationLogs: [],
      workoutSessions: [{ status: 'skipped' }],
      progressLogs: [],
      dietPlanId: null,
      workoutPlanId: null,
    });
    expect(result.workoutCompleted).toBe(false);
  });
});

describe('meal counts', () => {
  const aggregate = (statuses: string[]) =>
    aggregateDailyCheckin({
      plannedMeals: [
        { id: 'egg', mealType: 'breakfast' },
        { id: 'milk', mealType: 'breakfast' },
        { id: 'dal', mealType: 'lunch' },
      ],
      mealLogs: statuses.map((status, i) => ({
        mealPlanItemId: ['egg', 'milk'][i],
        mealType: 'breakfast',
        status,
        actualCalories: 100,
        actualProtein: 10,
      })),
      hydrationLogs: [],
      workoutSessions: [],
      progressLogs: [],
      dietPlanId: null,
      workoutPlanId: null,
    });

  it('counts a meal once all of its foods are logged', () => {
    expect(aggregate(['completed']).mealsCompleted).toBe(0);
    expect(aggregate(['completed']).caloriesConsumed).toBe(100);
    expect(aggregate(['completed', 'partial']).mealsCompleted).toBe(1);
    expect(aggregate(['completed', 'skipped']).mealsCompleted).toBe(1);
    expect(aggregate(['skipped', 'skipped']).mealsSkipped).toBe(1);
  });
});

describe('startOfLocalCalendarDay', () => {
  it('returns UTC midnight for local calendar components', () => {
    const d = new Date(2026, 6, 10, 15, 30, 0);
    const start = startOfLocalCalendarDay(d);
    expect(start.toISOString()).toBe('2026-07-10T00:00:00.000Z');
  });
});
