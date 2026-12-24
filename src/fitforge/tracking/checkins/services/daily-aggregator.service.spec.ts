import { DailyAggregatorService } from './daily-aggregator.service';

/** Water, meals and workouts logged at a moment must count towards that day in India. */
describe('DailyAggregatorService day boundaries', () => {
  const build = (loggedAt: Date) => {
    const within = (range: { gte: Date; lt: Date }) =>
      loggedAt >= range.gte && loggedAt < range.lt;
    const none = { findFirst: () => Promise.resolve(null) };
    const prisma = {
      mealLog: {
        findMany: ({
          where,
        }: {
          where: { OR: { consumedAt: { gte: Date; lt: Date } }[] };
        }) =>
          Promise.resolve(
            within(where.OR[0].consumedAt)
              ? [
                  {
                    status: 'completed',
                    actualCalories: 500,
                    actualProtein: 20,
                    mealPlanItemId: null,
                    mealPlanItem: null,
                  },
                ]
              : [],
          ),
      },
      progressLog: { findMany: () => Promise.resolve([]) },
      dietPlan: none,
      workoutPlan: none,
      mealPlan: none,
    };
    const hydration = {
      findForDay: (_: string, gte: Date, lt: Date) =>
        Promise.resolve(within({ gte, lt }) ? [{ amountMl: 250 }] : []),
    };
    const sessions = {
      findForDay: (_: string, gte: Date, lt: Date) =>
        Promise.resolve(within({ gte, lt }) ? [{ status: 'completed' }] : []),
    };
    const checkins = {
      findByUserAndDate: () => Promise.resolve(null),
      upsert: (_: string, checkInDate: Date, data: object) =>
        Promise.resolve({ checkInDate, ...data }),
    };
    return new DailyAggregatorService(
      ...([
        prisma,
        checkins,
        hydration,
        sessions,
      ] as unknown as ConstructorParameters<typeof DailyAggregatorService>),
    );
  };

  it.each([
    ['11:59 pm on the 24th', '2026-12-24T18:29:00Z', '2026-12-24'],
    ['12:30 am on the 25th', '2026-12-24T19:00:00Z', '2026-12-25'],
    ['5:29 am on the 25th', '2026-12-24T23:59:00Z', '2026-12-25'],
    ['5:31 am on the 25th', '2026-12-25T00:01:00Z', '2026-12-25'],
  ])('counts something logged at %s', async (_, moment, expected) => {
    const loggedAt = new Date(moment);
    const row = await build(loggedAt).rebuildForDate('user', loggedAt);
    expect(row).toMatchObject({
      checkInDate: new Date(`${expected}T00:00:00Z`),
      caloriesConsumed: 500,
      waterIntakeMl: 250,
      workoutCompleted: true,
    });
  });
});
