import { DietAiGateway } from './diet-ai.gateway';
import type { DietAiProvider } from './diet-ai.provider';
import { DietResponseValidator } from './diet-response.validator';
import type { GeminiService } from '../../../ai/gemini/gemini.service';

describe('DietAiGateway', () => {
  const valid = {
    goal: 'Fat Loss',
    dailyCalories: 2200,
    dailyProtein: 160,
    dailyCarbs: 220,
    dailyFats: 60,
    meals: [
      {
        dayNumber: 1,
        mealType: 'breakfast',
        foodName: 'Poha',
        quantity: 1,
      },
    ],
  };

  const ctx = {
    engineCalories: 2200,
    engineProtein: 160,
    restrictedFoods: [],
    allowedFoodNames: ['Poha'],
  };

  it('retries once when first response fails validation', async () => {
    const provider: DietAiProvider = {
      name: 'gemini',
      generateDiet: jest
        .fn()
        .mockResolvedValueOnce({ bad: true })
        .mockResolvedValueOnce(valid),
    };

    const gemini = {
      getLastUsedProvider: () => 'gemini',
      getLastUsedModel: () => 'gemini-2.5-flash-lite',
    } as unknown as GeminiService;

    const gateway = new DietAiGateway(
      provider,
      new DietResponseValidator(),
      gemini,
    );

    const result = await gateway.generateDiet('prompt', ctx);
    expect(result.response.goal).toBe('Fat Loss');
    expect(result.metadata.attempts).toBe(2);
    expect(provider.generateDiet).toHaveBeenCalledTimes(2);
    expect(provider.generateDiet).toHaveBeenLastCalledWith(
      expect.stringMatching(/^prompt[\s\S]*previous answer was rejected/),
    );
  });

  describe('when the foods cannot reach the targets', () => {
    const food = (name: string, protein: number) => ({
      name,
      calories: 200,
      protein,
      carbs: 25,
      fats: 6,
    });
    const foods = [food('Poha', 6), food('Egg', 8), food('Rice', 2)];
    const plan = (foodName: string) => ({
      ...valid,
      meals: [{ ...valid.meals[0], foodName }],
    });
    const generate = (...answers: unknown[]) => {
      const generateDiet = jest.fn();
      for (const answer of answers) {
        if (answer instanceof Error) generateDiet.mockRejectedValueOnce(answer);
        else generateDiet.mockResolvedValueOnce(answer);
      }
      const gateway = new DietAiGateway(
        { name: 'gemini', generateDiet },
        new DietResponseValidator(),
        {
          getLastUsedProvider: () => 'gemini',
          getLastUsedModel: () => 'x',
        } as unknown as GeminiService,
      );
      return gateway.generateDiet('prompt', {
        engineCalories: 200,
        engineProtein: 10,
        engineCarbs: 25,
        engineFats: 6,
        restrictedFoods: [],
        allowedFoodNames: foods.map(({ name }) => name),
        foods,
        onlyPlannedFoods: true,
      });
    };

    it.each([
      ['the second', plan('Poha'), plan('Egg')],
      ['the first', plan('Egg'), plan('Poha')],
      ['the first, if the retry fails', plan('Egg'), new Error('timeout')],
    ])('returns the closest plan: %s', async (_, first, second) => {
      const { response, metadata } = await generate(first, second);
      expect(response.meals.map((meal) => meal.foodName)).toEqual(['Egg']);
      // The real target is kept, so that the gap can be shown.
      expect(response.dailyProtein).toBe(10);
      expect(metadata.attempts).toBe(2);
    });

    it('still fails when a plan is too far off', async () => {
      await expect(generate(plan('Rice'), plan('Rice'))).rejects.toThrow(
        /meals add up to/,
      );
    });

    it('never accepts an unknown food', async () => {
      await expect(generate(plan('Cake'), plan('Cake'))).rejects.toThrow(
        /unknown food/,
      );
    });
  });

  it('does not call provider more than twice', async () => {
    const provider: DietAiProvider = {
      name: 'gemini',
      generateDiet: jest.fn().mockResolvedValue({ bad: true }),
    };

    const gemini = {
      getLastUsedProvider: () => 'gemini',
      getLastUsedModel: () => 'x',
    } as unknown as GeminiService;

    const gateway = new DietAiGateway(
      provider,
      new DietResponseValidator(),
      gemini,
    );

    await expect(gateway.generateDiet('prompt', ctx)).rejects.toBeTruthy();
    expect(provider.generateDiet).toHaveBeenCalledTimes(2);
  });
});
