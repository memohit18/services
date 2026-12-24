import { AiMealPlanService } from './ai-meal-plan.service';

type Steps = {
  collectContext: () => Promise<unknown>;
  buildPrompt: (context: unknown) => string;
};

async function promptFor(allergies: string | null) {
  const prisma = {
    dietPlan: {
      findFirst: jest.fn().mockResolvedValue({
        caloriesTarget: 2500,
        proteinTarget: 100,
        carbsTarget: 300,
        fatsTarget: 70,
        goal: 'maintenance',
      }),
    },
    userFoodPreference: {
      findMany: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ food: { name: 'Oats' } }]),
    },
  };
  const context = {
    buildCoachContext: jest.fn().mockResolvedValue({ profile: { allergies } }),
  };
  let prompt = '';
  const pipeline = {
    runJson: jest.fn(async (steps: Steps) => {
      prompt = steps.buildPrompt(await steps.collectContext());
      return { data: null };
    }),
  };
  const service = new AiMealPlanService(
    prisma as never,
    context as never,
    pipeline as never,
  );
  await service.generate('u1', { dietPlanId: 'd1', planType: 'weekly' });
  return prompt;
}

describe('AiMealPlanService', () => {
  it('tells the model to avoid allergies typed in the profile', async () => {
    const prompt = await promptFor(' peanuts, shellfish ');
    expect(prompt).toContain(
      'Avoid: Oats, anything containing (allergy): peanuts, shellfish',
    );
  });

  it('lists only restricted foods when no allergies are on file', async () => {
    expect(await promptFor(null)).toMatch(/Avoid: Oats\n/);
  });
});
