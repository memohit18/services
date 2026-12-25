import type { AiDietMeal } from './diet-response.schema';
import { foodKey, foodRule } from './food-rules';
import { balancePlan, type FoodMacros } from './meal-balancer';

const food = (
  name: string,
  calories: number,
  protein: number,
  carbs: number,
  fats: number,
): FoodMacros => ({ name, calories, protein, carbs, fats });

const CATALOG = [
  food('Chicken Breast', 165, 31, 0, 3.6),
  food('Egg', 78, 6, 0.6, 5),
  food('Milk', 150, 8, 12, 8),
  food('Paneer', 265, 18, 3, 20),
  food('Rice', 130, 2.5, 28, 0.3),
  food('Roti', 119, 4.5, 18.6, 3),
  food('Poha', 266, 4.2, 48.2, 5.6),
  food('Upma', 224, 6.4, 36.4, 5.6),
  food('Masoor Dal', 219, 13.5, 30.2, 5.6),
  food('Rajma', 191, 13.1, 34.2, 0.8),
  food('Curd', 92, 5.2, 7, 5),
  food('Fish', 162, 22.9, 0, 7.2),
  food('Banana', 105, 1.3, 26.9, 0.4),
  food('Apple', 95, 0.5, 25.1, 0.3),
  food('Peanuts', 176, 7.3, 6.4, 14.9),
  food('Palak Sabzi', 67, 3, 3.8, 5.3),
  food('Bhindi Sabzi', 66, 1.9, 4.5, 5.2),
];
const TARGET = { calories: 2819, protein: 130, carbs: 377, fats: 88 };

const day = (dayNumber: number): AiDietMeal[] =>
  (
    [
      ['breakfast', 'Poha', 1],
      ['breakfast', 'Milk', 4],
      ['lunch', 'Roti', 2.5],
      ['lunch', 'Masoor Dal', 1],
      ['lunch', 'Palak Sabzi', 1],
      ['snack', 'Banana', 1],
      ['dinner', 'Paneer', 4],
      ['dinner', 'Rice', 2],
    ] as const
  ).map(([mealType, foodName, quantity]) => ({
    dayNumber,
    mealType,
    foodName,
    quantity,
  }));

const WEEK = [1, 2, 3, 4, 5, 6, 7].flatMap(day);

describe('balancePlan', () => {
  const plan = balancePlan(WEEK, CATALOG, TARGET);

  it('meets calories, protein, carbs and fat every day', () => {
    expect(plan).toHaveLength(7);
    for (const { total } of plan) {
      expect(Math.abs(total.calories / TARGET.calories - 1)).toBeLessThan(0.05);
      expect(total.protein).toBeGreaterThanOrEqual(TARGET.protein * 0.95);
      expect(Math.abs(total.carbs / TARGET.carbs - 1)).toBeLessThan(0.1);
      expect(Math.abs(total.fats / TARGET.fats - 1)).toBeLessThan(0.1);
    }
  });

  it('keeps every food within its daily limit and portion step', () => {
    for (const { meals } of plan) {
      const perDay = new Map<string, number>();
      for (const { foodName, quantity } of meals) {
        const key = foodKey(foodName);
        perDay.set(key, (perDay.get(key) ?? 0) + quantity);
        const { step } = foodRule({ name: foodName, calories: 100 });
        expect(quantity % step).toBe(0);
      }
      for (const [name, quantity] of perDay) {
        expect(quantity).toBeLessThanOrEqual(
          foodRule({ name, calories: 100 }).perDay,
        );
      }
    }
  });

  it('gives each day its own menu when the model repeats one', () => {
    const menus = plan.map(({ meals }) =>
      meals
        .map((m) => m.mealType + m.foodName)
        .sort()
        .join(),
    );
    expect(new Set(menus).size).toBe(7);
  });

  it('never adds foods the model left out when the user has allergies', () => {
    const planned = new Set(WEEK.map((meal) => meal.foodName));
    const strict = balancePlan(WEEK, CATALOG, TARGET, {
      onlyPlannedFoods: true,
    });
    for (const { meals } of strict) {
      for (const { foodName } of meals) {
        expect(planned.has(foodName)).toBe(true);
      }
    }
  });

  it('turns a plain rice dinner into a complete meal', () => {
    const week = WEEK.filter(
      (meal) => meal.dayNumber !== 1 || meal.foodName !== 'Paneer',
    );
    const [first] = balancePlan(week, CATALOG, TARGET);
    const dinner = first.meals.filter((meal) => meal.mealType === 'dinner');
    const names = dinner.map((meal) => meal.foodName).join();
    const calories = dinner.reduce(
      (sum, meal) =>
        sum +
        meal.quantity * CATALOG.find((f) => f.name === meal.foodName)!.calories,
      0,
    );
    expect(names).toMatch(/Rice|Roti/);
    expect(names).toMatch(/Chicken|Fish|Paneer|Dal|Rajma|Egg/);
    expect(names).toMatch(/Sabzi/);
    expect(calories / TARGET.calories).toBeGreaterThan(0.18);
  });

  it('allows at most three fruits a day, two of them bananas', () => {
    const fruity = WEEK.map((meal) => ({
      ...meal,
      quantity: meal.foodName === 'Banana' ? 6 : meal.quantity,
    }));
    for (const { meals } of balancePlan(fruity, CATALOG, TARGET)) {
      const count = (name: string) =>
        meals
          .filter((meal) => meal.foodName === name)
          .reduce((sum, meal) => sum + meal.quantity, 0);
      expect(count('Banana')).toBeLessThanOrEqual(2);
      expect(count('Banana') + count('Apple')).toBeLessThanOrEqual(3);
    }
  });

  it('does not build the whole week on one protein or breakfast', () => {
    const days = balancePlan(WEEK, CATALOG, TARGET);
    const daysWith = (name: string) =>
      days.filter(({ meals }) => meals.some((meal) => meal.foodName === name))
        .length;
    for (const name of ['Chicken Breast', 'Fish', 'Paneer']) {
      expect(daysWith(name)).toBeLessThanOrEqual(5);
    }
    expect(daysWith('Poha')).toBeLessThan(7);
  });

  it('keeps meals to a sensible size with one staple at breakfast', () => {
    const heavy = WEEK.flatMap((meal) =>
      meal.mealType === 'breakfast'
        ? [meal, { ...meal, foodName: 'Roti', quantity: 2 }]
        : [meal],
    );
    for (const { meals } of balancePlan(heavy, CATALOG, TARGET)) {
      const breakfast = meals.filter((meal) => meal.mealType === 'breakfast');
      expect(
        breakfast.filter((meal) => /Roti|Poha|Upma|Idli/.test(meal.foodName))
          .length,
      ).toBeLessThanOrEqual(1);
      for (const type of ['breakfast', 'lunch', 'snack', 'dinner']) {
        const calories = meals
          .filter((meal) => meal.mealType === type)
          .reduce(
            (sum, meal) =>
              sum +
              meal.quantity *
                CATALOG.find((f) => f.name === meal.foodName)!.calories,
            0,
          );
        expect(calories / TARGET.calories).toBeLessThan(0.38);
      }
    }
  });

  it('removes foods that do not suit breakfast', () => {
    const odd = WEEK.flatMap((meal) =>
      meal.foodName === 'Poha'
        ? [
            meal,
            { ...meal, foodName: 'Rajma' },
            { ...meal, foodName: 'Chicken Breast' },
          ]
        : [meal],
    );
    for (const { meals } of balancePlan(odd, CATALOG, TARGET)) {
      const breakfast = meals.filter((meal) => meal.mealType === 'breakfast');
      expect(breakfast.map((meal) => meal.foodName).join()).not.toMatch(
        /Rajma|Dal|Chicken|Fish/,
      );
    }
  });

  it('serves at least a full portion of sabzi', () => {
    const small = WEEK.map((meal) => ({
      ...meal,
      quantity: /Sabzi/.test(meal.foodName) ? 0.5 : meal.quantity,
    }));
    const sabzi = balancePlan(small, CATALOG, TARGET)
      .flatMap(({ meals }) => meals)
      .filter((meal) => /Sabzi/.test(meal.foodName));
    expect(sabzi.length).toBeGreaterThan(0);
    for (const { quantity } of sabzi)
      expect(quantity).toBeGreaterThanOrEqual(1);
  });

  it('never loses a meal when its foods are over their daily limits', () => {
    const crowded = WEEK.flatMap((meal) => {
      if (meal.mealType === 'dinner') return [];
      return meal.foodName === 'Roti'
        ? [
            meal,
            { ...meal, foodName: 'Palak Sabzi', quantity: 4 },
            {
              ...meal,
              mealType: 'dinner' as const,
              foodName: 'Palak Sabzi',
              quantity: 2,
            },
          ]
        : [meal];
    });
    for (const { meals } of balancePlan(crowded, CATALOG, TARGET)) {
      const dinner = meals.filter((meal) => meal.mealType === 'dinner');
      expect(dinner.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('does not serve the same curd and nuts every day', () => {
    const catalog = [
      ...CATALOG,
      food('Chaas', 80, 6.6, 9.6, 2.1),
      food('Almonds', 88, 3.2, 3, 7.7),
      food('Peanut Butter', 96, 3.6, 3.6, 8.2),
    ];
    const same = WEEK.flatMap((meal) => {
      if (meal.foodName === 'Banana') {
        return [meal, { ...meal, foodName: 'Peanut Butter' }];
      }
      return meal.foodName === 'Rice'
        ? [meal, { ...meal, foodName: 'Curd', quantity: 1 }]
        : [meal];
    });
    const days = balancePlan(same, catalog, TARGET);
    for (const name of ['Curd', 'Chaas', 'Milk', 'Peanut Butter']) {
      const count = days.filter(({ meals }) =>
        meals.some((meal) => meal.foodName === name),
      ).length;
      expect(count).toBeLessThanOrEqual(5);
    }
  });

  it('builds a full protein week from vegan foods alone', () => {
    const catalog = [
      food('Roti', 119, 4.5, 18.6, 3),
      food('Rice', 130, 2.5, 28, 0.3),
      food('Poha', 266, 4.2, 48.2, 5.6),
      food('Besan Chilla', 199, 9, 23.1, 7.7),
      food('Soya Tofu', 126, 14.5, 6.9, 4.5),
      food('Soya Milk', 80, 7, 4, 4),
      food('Soya Chunks', 98, 15.4, 10.2, 0.4),
      food('Rajma', 191, 13.1, 34.2, 0.8),
      food('Chana', 246, 13.4, 41.1, 3.9),
      food('Banana', 105, 1.3, 26.9, 0.4),
      food('Peanuts', 176, 7.3, 6.4, 14.9),
      food('Palak Sabzi', 67, 3, 3.8, 5.3),
      food('Bhindi Sabzi', 66, 1.9, 4.5, 5.2),
    ];
    const swaps: Record<string, string> = {
      Milk: 'Soya Milk',
      Paneer: 'Soya Tofu',
      'Masoor Dal': 'Rajma',
    };
    const week = WEEK.map((meal) => ({
      ...meal,
      foodName: swaps[meal.foodName] ?? meal.foodName,
    }));
    const target = { calories: 2354, protein: 120, carbs: 304, fats: 73 };
    for (const { total } of balancePlan(week, catalog, target)) {
      expect(total.protein).toBeGreaterThanOrEqual(target.protein * 0.9);
      expect(Math.abs(total.calories / target.calories - 1)).toBeLessThan(0.1);
    }
  });
});
