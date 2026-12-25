import { FitnessProfileService } from './fitness-profile.service';

describe('FitnessProfileService.clearLogs', () => {
  it('deletes only the logs, and only those of this user', async () => {
    const touched: string[] = [];
    const prisma = new Proxy(
      { $transaction: (queries: Promise<unknown>[]) => Promise.all(queries) },
      {
        get: (target, table: string) =>
          table in target
            ? target[table as keyof typeof target]
            : {
                deleteMany: (args: unknown) => {
                  touched.push(table);
                  expect(args).toEqual({ where: { userId: 'u1' } });
                  return Promise.resolve({ count: touched.length });
                },
              },
      },
    );
    const clearUserFitForgeCache = jest.fn();
    const service = new FitnessProfileService(
      prisma as never,
      { clearUserFitForgeCache } as never,
      {} as never,
      {} as never,
    );

    expect(await service.clearLogs('u1')).toEqual({
      sets: 1,
      workouts: 2,
      meals: 3,
      water: 4,
      progress: 5,
      days: 6,
    });
    expect(touched).toEqual([
      'workoutLog',
      'workoutSessionLog',
      'mealLog',
      'hydrationLog',
      'progressLog',
      'dailyCheckin',
    ]);
    expect(clearUserFitForgeCache).toHaveBeenCalledWith('u1');
  });
});
