import { DietService } from './diet.service';

const food = (name: string, dietType: string | null) => ({
  name,
  dietType,
  isVerified: true,
  calories: 100,
  protein: 5,
  carbs: 10,
  fats: 2,
  servingSize: '1 serving',
  servingAmount: null,
  servingUnit: null,
});

const FOODS = [
  food('Roti', 'vegan'),
  food('Paneer', 'vegetarian'),
  food('Curd', 'vegetarian'),
  food('Egg', 'eggetarian'),
  food('Fish', 'non_vegetarian'),
  food('Mystery Mix', null),
];

/** Added by the user, so never part of a plan. */
const OWN_FOOD = { ...food('Sattu Paratha', 'vegan'), isVerified: false };

/** Runs generate() up to the AI call and returns what the AI would be given. */
async function aiRequestFor(dietType: string) {
  const prisma = {
    userFitnessProfile: {
      findUnique: jest.fn().mockResolvedValue({
        dietType,
        fitnessGoal: 'maintenance',
        weightKg: 60,
        activityLevel: 'moderately_active',
        allergies: null,
      }),
    },
    userNutritionPreference: { findUnique: jest.fn().mockResolvedValue(null) },
    transformationTarget: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ dailyCalorieTarget: 2200, proteinTarget: 90 }),
    },
    userFoodPreference: {
      findMany: jest.fn().mockResolvedValue([
        { preferenceType: 'favorite', food: FOODS[0] },
        { preferenceType: 'favorite', food: FOODS[1] },
        { preferenceType: 'available', food: FOODS[2] },
        { preferenceType: 'favorite', food: OWN_FOOD },
        { preferenceType: 'available', food: OWN_FOOD },
      ]),
    },
    foodMaster: { findMany: jest.fn().mockResolvedValue(FOODS) },
  };
  const generateDiet = jest.fn().mockRejectedValue(new Error('stop here'));
  const service = new DietService(
    prisma as never,
    {} as never,
    {} as never,
    { generateDiet } as never,
    {} as never,
  );
  await expect(service.generate('u1')).rejects.toThrow('stop here');
  const [prompt, rules] = generateDiet.mock.calls[0] as [
    string,
    { allowedFoodNames: string[] },
  ];
  return { prompt, allowed: rules.allowedFoodNames };
}

describe('DietService food catalog', () => {
  it('gives a vegan only foods labelled vegan', async () => {
    const { prompt, allowed } = await aiRequestFor('vegan');
    expect(allowed).toEqual(['Roti']);
    expect(prompt).toContain('- Favorite foods: Roti\n');
    expect(prompt).toContain('- Available foods (prefer): any from catalog');
    expect(prompt).not.toMatch(/- (Paneer|Curd|Egg|Fish|Mystery Mix) /);
  });

  it.each([
    ['vegetarian', ['Roti', 'Paneer', 'Curd', 'Mystery Mix']],
    ['eggetarian', ['Roti', 'Paneer', 'Curd', 'Egg', 'Mystery Mix']],
    ['non_vegetarian', FOODS.map(({ name }) => name)],
  ])('keeps the catalog for %s', async (dietType, expected) => {
    const { prompt, allowed } = await aiRequestFor(dietType);
    expect(allowed).toEqual(expected);
    expect(prompt).toContain('- Favorite foods: Roti, Paneer\n');
    expect(prompt).not.toContain('Sattu Paratha');
  });
});
