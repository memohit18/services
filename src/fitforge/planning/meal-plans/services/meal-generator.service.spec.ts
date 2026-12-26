import { MealGeneratorService } from './meal-generator.service';

const food = (name: string) => ({
  id: name,
  name,
  calories: 150,
  protein: 10,
  carbs: 15,
  fats: 5,
});
const CATALOG = ['Chana', 'Oats Cooked', 'Peanut Butter', 'Rajma'].map(food);
const findFoods = jest.fn().mockResolvedValue(CATALOG);

/** Names of the foods in the plan that "Generate" saves. */
async function plannedFoods(allergies: string | null, restricted: string[]) {
  const create = jest.fn().mockResolvedValue({});
  const prisma = {
    dietPlan: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'd1',
        caloriesTarget: 2000,
        proteinTarget: 90,
        carbsTarget: 250,
        fatsTarget: 60,
        mealDistribution: null,
      }),
    },
    userFitnessProfile: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ dietType: 'vegetarian', allergies }),
    },
    userFoodPreference: {
      findMany: jest.fn().mockResolvedValue(
        restricted.map((name) => ({
          preferenceType: 'restricted',
          foodId: name,
          food: { id: name, name },
        })),
      ),
    },
    foodMaster: { findMany: findFoods },
    mealPlan: { findFirst: jest.fn().mockResolvedValue(null), create },
  };
  const service = new MealGeneratorService(prisma as never);
  await service.generate('u1', { dietPlanId: 'd1', planType: 'weekly' });
  const [[{ data }]] = create.mock.calls as [
    [{ data: { items: { create: Array<{ foodId: string }> } } }],
  ];
  return [...new Set(data.items.create.map((item) => item.foodId))].sort();
}

describe('MealGeneratorService', () => {
  it('uses the whole catalog when nothing is blocked', async () => {
    expect(await plannedFoods(null, [])).toEqual(CATALOG.map((f) => f.name));
  });

  it('does not look at foods the user added', async () => {
    await plannedFoods(null, []);
    const [[{ where }]] = findFoods.mock.calls as [[{ where: object }]];
    expect(where).toMatchObject({ AND: [{ isVerified: true }, {}] });
    expect(JSON.stringify(where)).not.toContain('createdByUserId');
  });

  it('leaves out allergies typed in the profile and restricted foods', async () => {
    expect(await plannedFoods('peanuts', ['Oats'])).toEqual(['Chana', 'Rajma']);
  });

  it('refuses to make a plan when every food is blocked', async () => {
    await expect(
      plannedFoods('peanut, oats, chana, rajma', []),
    ).rejects.toThrow('No eligible foods');
  });
});
