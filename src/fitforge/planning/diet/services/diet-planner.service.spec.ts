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
