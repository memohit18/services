import type { AiDietMeal } from './diet-response.schema';
import { balancePlan } from './meal-balancer';

const CATALOG = [
  { name: 'Chicken Breast', calories: 165, protein: 31, fats: 3.6 },
  { name: 'Egg', calories: 78, protein: 6, fats: 5 },
  { name: 'Milk', calories: 150, protein: 8, fats: 8 },
  { name: 'Paneer', calories: 265, protein: 18, fats: 20 },
  { name: 'Rice', calories: 130, protein: 2.5, fats: 0.3 },
];
const TARGET = { calories: 2819, protein: 130 };

const meal = (
  mealType: AiDietMeal['mealType'],
  foodName: string,
  quantity: number,
  dayNumber = 1,
): AiDietMeal => ({ dayNumber, mealType, foodName, quantity });

/** One small food per meal, the pattern that produced ~1,200 kcal days. */
const thinDay = [
  meal('breakfast', 'Milk', 1),
  meal('lunch', 'Paneer', 1.5),
  meal('snack', 'Egg', 2),
  meal('dinner', 'Rice', 2),
  meal('dinner', 'Chicken Breast', 1, 2),
  meal('breakfast', 'Egg', 2, 2),
  meal('lunch', 'Rice', 2, 2),
  meal('snack', 'Milk', 1, 2),
];

describe('balancePlan', () => {
  it('brings a far too small day up to its calorie and protein targets', () => {
    for (const day of balancePlan(thinDay, CATALOG, TARGET)) {
      expect(Math.abs(day.total.calories - 2819) / 2819).toBeLessThan(0.05);
      expect(day.total.protein).toBeGreaterThanOrEqual(125);
    }
  });

  it('scales an oversized day down', () => {
    const big = ['breakfast', 'lunch', 'dinner'].flatMap((type) =>
      ['Chicken Breast', 'Rice', 'Milk'].map((food) =>
        meal(type as AiDietMeal['mealType'], food, 6),
      ),
    );
    const [day] = balancePlan(big, CATALOG, { calories: 1800, protein: 100 });
    expect(Math.abs(day.total.calories - 1800) / 1800).toBeLessThan(0.05);
  });

  it('keeps portions sensible and never introduces an unplanned food', () => {
    const planned = new Set(thinDay.map((m) => m.foodName));
    for (const day of balancePlan(thinDay, CATALOG, TARGET)) {
      for (const item of day.meals) {
        const food = CATALOG.find((f) => f.name === item.foodName)!;
        expect(planned.has(item.foodName)).toBe(true);
        expect(item.quantity).toBeGreaterThanOrEqual(0.5);
        expect(item.quantity).toBeLessThanOrEqual(4);
        expect(item.quantity * food.calories).toBeLessThanOrEqual(600);
      }
      const paneer = day.meals
        .filter((m) => m.foodName === 'Paneer')
        .reduce((sum, m) => sum + m.quantity, 0);
      expect(paneer).toBeLessThanOrEqual(3.5);
      expect((day.total.fats * 9) / day.total.calories).toBeLessThan(0.42);
    }
  });

  it('merges a food listed twice in the same meal', () => {
    const [day] = balancePlan(
      [meal('lunch', 'Rice', 1), meal('lunch', 'rice', 1)],
      CATALOG,
      { calories: 260, protein: 5 },
    );
    expect(day.meals).toHaveLength(1);
  });
});
