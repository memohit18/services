import { BadRequestException } from '@nestjs/common';
import { DietResponseValidator } from './diet-response.validator';

describe('DietResponseValidator', () => {
  const validator = new DietResponseValidator();

  const baseCtx = {
    engineCalories: 2200,
    engineProtein: 160,
    restrictedFoods: ['Samosa'],
    allowedFoodNames: ['Poha', 'Dal Rice', 'Paneer Bhurji', 'Apple'],
  };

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
      {
        dayNumber: 1,
        mealType: 'lunch',
        foodName: 'Dal Rice',
        quantity: 1,
      },
    ],
  };

  it('accepts a valid AI diet response', () => {
    const result = validator.validate(valid, baseCtx);
    expect(result.goal).toBe('Fat Loss');
    expect(result.meals).toHaveLength(2);
  });

  it('rejects missing meals', () => {
    expect(() =>
      validator.validate({ ...valid, meals: [] }, baseCtx),
    ).toThrow(BadRequestException);
  });

  it('rejects restricted foods', () => {
    expect(() =>
      validator.validate(
        {
          ...valid,
          meals: [
            {
              dayNumber: 1,
              mealType: 'snack',
              foodName: 'Samosa',
              quantity: 1,
            },
          ],
        },
        baseCtx,
      ),
    ).toThrow(/restricted food/i);
  });

  it('rejects unknown foods', () => {
    expect(() =>
      validator.validate(
        {
          ...valid,
          meals: [
            {
              dayNumber: 1,
              mealType: 'dinner',
              foodName: 'Unknown Dish',
              quantity: 1,
            },
          ],
        },
        baseCtx,
      ),
    ).toThrow(/unknown food/i);
  });

  it('rejects macros far from engine targets', () => {
    expect(() =>
      validator.validate({ ...valid, dailyCalories: 3500 }, baseCtx),
    ).toThrow(/outside 10%/i);
  });

  it('rejects foods that contain a restricted food', () => {
    const ctx = {
      ...baseCtx,
      restrictedFoods: ['Oats'],
      allowedFoodNames: ['Oats Cooked'],
    };
    const meals = [{ ...valid.meals[0], foodName: 'Oats Cooked' }];
    expect(() => validator.validate({ ...valid, meals }, ctx)).toThrow(
      /restricted food/i,
    );
  });

  describe('real totals', () => {
    const foods = [
      { name: 'Poha', calories: 266, protein: 4.2, carbs: 48.2, fats: 5.6 },
      { name: 'Dal Rice', calories: 300, protein: 14, carbs: 48, fats: 5 },
      { name: 'Paneer Bhurji', calories: 280, protein: 20, carbs: 8, fats: 18 },
    ];
    const ctx = {
      ...baseCtx,
      engineCalories: 1800,
      engineProtein: 75,
      engineCarbs: 260,
      engineFats: 50,
      foods,
    };

    it('stores the calculated targets and meals that reach them', () => {
      const meals = [
        ...valid.meals,
        {
          dayNumber: 1,
          mealType: 'dinner',
          foodName: 'Paneer Bhurji',
          quantity: 1,
        },
      ];
      const result = validator.validate({ ...valid, meals }, ctx);
      const calories = result.meals.reduce(
        (sum, m) =>
          sum + m.quantity * foods.find((f) => f.name === m.foodName)!.calories,
        0,
      );
      expect(Math.abs(calories - 1800) / 1800).toBeLessThan(0.1);
      expect(result).toMatchObject({
        dailyCalories: 1800,
        dailyProtein: 75,
        dailyCarbs: 260,
        dailyFats: 50,
      });
    });

    it('rejects a plan whose foods cannot reach the targets', () => {
      expect(() =>
        validator.validate(
          { ...valid, meals: [valid.meals[0]] },
          { ...ctx, foods: [foods[0]] },
        ),
      ).toThrow(/Day 1 meals add up to/);
    });

    it('rejects missing days', () => {
      expect(() =>
        validator.validate(valid, { ...baseCtx, days: 7, mealsPerDay: 2 }),
      ).toThrow(/Day 2 has 0 of 2 meals/);
    });
  });
});
