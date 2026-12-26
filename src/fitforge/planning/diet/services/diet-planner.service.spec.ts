import { calendarDay } from '../../../shared/utils/calendar-day';
import { DietPlannerService } from './diet-planner.service';

type Where = { OR?: Array<{ dietType: { in: string[] } | null }> };

const food = (id: string, name: string, protein: number) => ({
  id,
  name,
  protein,
  calories: 100,
  carbs: 10,
  fats: 5,
  category: 'legume',
});
const PENDING = { foodId: 'f1', foodName: 'Roti', carbs: 20, protein: 5 };
const MEALS = [
  {
    status: 'pending',
    items: [{ ...PENDING, logStatus: 'pending', calories: 100 }],
  },
];

/** Suggests a swap when every food search returns `foods`, best first. */
async function suggestSwap(
  profile: { dietType: string; allergies: string | null } | null,
  foods: ReturnType<typeof food>[] = [],
  restricted: string[] = [],
) {
  const findMany = jest.fn().mockResolvedValue(foods);
  const service = new DietPlannerService(
    { foodMaster: { findMany } } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const swap = await service['buildSwapSuggestion'](
    MEALS as never,
    profile,
    restricted.map((name) => ({ id: `other ${name}`, name })),
  );
  const calls = findMany.mock.calls as Array<[{ where: Where }]>;
  return {
    name: swap?.suggested.name ?? null,
    diets: calls.map(([{ where }]) => where.OR),
  };
}

describe('DietPlannerService swap suggestion', () => {
  const foods = [
    food('a', 'Peanuts', 20),
    food('b', 'Soya Chunks', 15),
    food('c', 'Chana', 10),
  ];
  const everything = { dietType: 'non_vegetarian', allergies: null };

  it('keeps to the diet in every search, including the last resort', async () => {
    const vegan = [{ dietType: { in: ['vegan'] } }];
    const { diets } = await suggestSwap({ dietType: 'vegan', allergies: null });
    expect(diets).toEqual([vegan, vegan, vegan]);
  });

  it('does not limit someone who eats everything', async () => {
    const { diets } = await suggestSwap(everything);
    expect(diets).toEqual([undefined, undefined, undefined]);
  });

  it('suggests the best food when nothing is blocked', async () => {
    expect((await suggestSwap(everything, foods)).name).toBe('Peanuts');
    expect((await suggestSwap(null, foods)).name).toBe('Peanuts');
  });

  it('skips foods the user is allergic to', async () => {
    const profile = { ...everything, allergies: 'peanut and soy' };
    expect((await suggestSwap(profile, foods)).name).toBe('Chana');
  });

  it('skips foods the user restricted', async () => {
    const { name } = await suggestSwap(everything, foods, ['Peanuts']);
    expect(name).toBe('Soya Chunks');
  });

  it('suggests nothing when every food is blocked', async () => {
    const profile = { ...everything, allergies: 'peanuts, soy' };
    const { name, diets } = await suggestSwap(profile, foods, ['Chana']);
    expect(name).toBeNull();
    expect(diets).toHaveLength(3);
  });
});

describe('DietPlannerService dashboard', () => {
  it('applies allergies and restricted foods to the tip and the swap', async () => {
    const item = (id: string, mealType: string) => ({
      id,
      dayNumber: 1,
      mealType,
      foodId: 'f1',
      quantity: 1,
      calories: 100,
      protein: 5,
      carbs: 20,
      fats: 2,
      food: food('f1', 'Roti', 5),
    });
    const lunch = item('i1', 'lunch');
    const findPreferences = jest
      .fn()
      .mockResolvedValue([{ food: { id: 'b', name: 'Soya Chunks' } }]);
    const none = jest.fn().mockResolvedValue(null);
    const prisma = {
      userFitnessProfile: {
        findUnique: jest.fn().mockResolvedValue({
          dietType: 'vegetarian',
          allergies: 'dairy, peanuts',
          fitnessGoal: 'maintenance',
        }),
      },
      transformationTarget: { findFirst: none },
      dailyCheckin: { findUnique: none },
      workoutPlan: { findFirst: none },
      userFoodPreference: { findMany: findPreferences },
      mealLog: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { mealPlanItemId: 'i1', status: 'completed', mealPlanItem: lunch },
          ]),
      },
      foodMaster: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            food('a', 'Peanuts', 20),
            food('b', 'Soya Chunks', 15),
            food('c', 'Chana', 10),
          ]),
      },
    };
    const service = new DietPlannerService(
      prisma as never,
      {
        getActive: jest.fn().mockResolvedValue({
          id: 'd1',
          version: 1,
          caloriesTarget: 2000,
          proteinTarget: 90,
        }),
      } as never,
      {
        getActive: jest.fn().mockResolvedValue({
          id: 'm1',
          createdAt: new Date(),
          startDate: new Date(),
          items: [1, 2, 3, 4, 5, 6, 7].flatMap((dayNumber) => [
            { ...lunch, dayNumber },
            { ...item('i2', 'dinner'), dayNumber },
          ]),
        }),
      } as never,
      {} as never,
      { getForPlanner: jest.fn().mockResolvedValue(null) } as never,
    );

    const { coachInsight, swapSuggestion, plan } =
      await service.getDashboard('u1');
    expect(plan.targetNote).toMatch(
      /10 g of protein.*target is.*90 g of protein/,
    );
    expect(coachInsight?.message).toContain('adding tofu or chana as a side');
    expect(swapSuggestion?.suggested.name).toBe('Chana');
    expect(findPreferences).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'u1',
          preferenceType: { in: ['allergy', 'restricted'] },
        },
      }),
    );
  });
});

const macros = (calories: number) => ({
  calories,
  protein: 10,
  carbs: 100,
  fats: 5,
});

/** The planner for three planned breakfast foods and the given meal logs. */
async function dashboardWith(logs: object[], date?: string) {
  const planned = (id: string) => ({
    id,
    dayNumber: 1,
    mealType: 'breakfast',
    foodId: id,
    quantity: 1,
    food: { id, name: id, ...macros(300) },
    ...macros(300),
  });
  const none = jest.fn().mockResolvedValue(null);
  const service = new DietPlannerService(
    {
      userFitnessProfile: { findUnique: none },
      transformationTarget: { findFirst: none },
      dailyCheckin: { findUnique: none },
      workoutPlan: { findFirst: none },
      userFoodPreference: { findMany: jest.fn().mockResolvedValue([]) },
      mealLog: { findMany: jest.fn().mockResolvedValue(logs) },
      foodMaster: { findMany: jest.fn().mockResolvedValue([]) },
    } as never,
    {
      getActive: jest.fn().mockResolvedValue({
        id: 'd',
        version: 1,
        carbsTarget: 400,
        fatsTarget: 60,
      }),
    } as never,
    {
      getActive: jest.fn().mockResolvedValue({
        id: 'm',
        startDate: new Date(),
        items: Array.from({ length: 7 }, (_, day) =>
          ['oats', 'milk', 'curd'].map((id) => ({
            ...planned(id),
            dayNumber: day + 1,
          })),
        ).flat(),
      }),
    } as never,
    {} as never,
    { getForPlanner: jest.fn().mockResolvedValue(null) } as never,
  );
  return service.getDashboard('u1', date);
}

describe('DietPlannerService totals', () => {
  it('counts what was eaten: replacements, extras and half portions', async () => {
    const paratha = { id: 'p', name: 'Sattu Paratha', ...macros(250) };
    const logs = [
      {
        mealPlanItemId: 'oats',
        status: 'replaced',
        consumedQuantity: 3,
        replacementFood: paratha,
      },
      { mealPlanItemId: 'milk', status: 'skipped', replacementFood: null },
      {
        mealPlanItemId: 'curd',
        status: 'partial',
        consumedQuantity: 0.5,
        replacementFood: null,
      },
      {
        mealPlanItemId: null,
        status: 'completed',
        consumedQuantity: 1,
        originalFood: { id: 'b', name: 'Banana', ...macros(100) },
      },
    ];
    const { progress, meals } = await dashboardWith(logs);
    expect(progress.calories.consumed).toBe(3 * 250 + 100 + 150);
    expect(progress.carbs.consumed).toBe(300 + 100 + 50);
    expect(progress.fats).toEqual({ consumed: 23, remaining: 37, percent: 38 });
    expect(meals[0].status).toBe('completed');
    expect(meals[0].description).toContain('Sattu Paratha');
    // The skipped milk is left out of the meal, but can still be undone.
    expect(meals[0].macros.calories).toBe(3 * 250 + 300);
    expect(meals[0].description).not.toContain('milk');
    expect(meals[0].items).toHaveLength(3);
  });

  it('still shows what was planned when the whole meal is skipped', async () => {
    const { meals } = await dashboardWith(
      ['oats', 'milk', 'curd'].map((mealPlanItemId) => ({
        mealPlanItemId,
        status: 'skipped',
        replacementFood: null,
      })),
    );
    expect(meals[0].status).toBe('skipped');
    expect(meals[0].macros.calories).toBe(900);
    expect(meals[0].description).toContain('milk');
  });
});

describe('DietPlannerService coach message', () => {
  const dayFromNow = (days: number) =>
    new Date(calendarDay().getTime() + days * 864e5).toISOString().slice(0, 10);
  const eaten = ['oats', 'milk', 'curd'].map((mealPlanItemId) => ({
    mealPlanItemId,
    status: 'completed',
    consumedQuantity: 1,
    replacementFood: null,
  }));
  const messageFor = async (logs: object[], date?: string) =>
    (await dashboardWith(logs, date)).coachInsight.message;

  it('counts the meals left when the day is today', async () => {
    const expected = /^You have 1 meal remaining today\./;
    expect(await messageFor([])).toMatch(expected);
    expect(await messageFor([], dayFromNow(0))).toMatch(expected);
  });

  it('looks back on a past day', async () => {
    expect(await messageFor([], dayFromNow(-1))).toBe(
      "1 meal wasn't logged on this day.",
    );
    expect(await messageFor(eaten, dayFromNow(-1))).toBe(
      'All planned meals were logged on this day.',
    );
  });

  it('looks ahead to a future day', async () => {
    expect(await messageFor([], dayFromNow(1))).toBe(
      '1 meal is planned for this day.',
    );
  });
});
