import type { AiDietMeal } from './diet-response.schema';

export type FoodMacros = {
  name: string;
  calories: number;
  protein: number;
  fats: number;
};
export type DayTarget = { calories: number; protein: number };

const STEP = 0.5;
const MAX_SERVINGS = 4;
/** Keeps one food from filling the day (e.g. at most ~225 g of paneer). */
const MAX_CALORIES_PER_FOOD = 600;
const MAX_FOODS_PER_MEAL = 4;
/** Beyond these shares of the day's calories a menu stops being realistic. */
const MAX_FOOD_SHARE = 0.3;
const MAX_FAT_SHARE = 0.38;
const MAX_MEAL_SHARE: Record<AiDietMeal['mealType'], number> = {
  breakfast: 0.35,
  lunch: 0.4,
  snack: 0.25,
  dinner: 0.4,
};

const keyOf = (name: string) => name.trim().toLowerCase();

function maxServings(food: FoodMacros): number {
  const byCalories = MAX_CALORIES_PER_FOOD / Math.max(1, food.calories);
  const capped = Math.min(MAX_SERVINGS, Math.floor(byCalories / STEP) * STEP);
  return Math.max(STEP, capped);
}

export function sumMeals(meals: AiDietMeal[], foods: Map<string, FoodMacros>) {
  let calories = 0;
  let protein = 0;
  let fats = 0;
  for (const meal of meals) {
    const food = foods.get(keyOf(meal.foodName));
    if (!food) continue;
    calories += food.calories * meal.quantity;
    protein += food.protein * meal.quantity;
    fats += food.fats * meal.quantity;
  }
  return {
    calories: Math.round(calories),
    protein: Math.round(protein),
    fats: Math.round(fats),
  };
}

const slotKey = (meal: AiDietMeal) =>
  `${meal.mealType}|${keyOf(meal.foodName)}`;

/** Lower is better: distance from the targets plus how unrealistic the day is. */
function cost(
  meals: AiDietMeal[],
  foods: Map<string, FoodMacros>,
  target: DayTarget,
  usual: Set<string>,
): number {
  const total = sumMeals(meals, foods);
  const calorieGap = (total.calories - target.calories) / target.calories;
  const proteinShort = Math.max(0, 1 - total.protein / target.protein);
  const proteinOver = Math.max(0, total.protein / target.protein - 1.2);

  let lopsided = 0;
  for (const type of new Set(meals.map((m) => m.mealType))) {
    const slot = meals.filter((m) => m.mealType === type);
    const share = sumMeals(slot, foods).calories / target.calories;
    lopsided += Math.max(0, share - MAX_MEAL_SHARE[type]) ** 2;
  }
  const perFood = new Map<string, number>();
  for (const meal of meals) {
    const key = keyOf(meal.foodName);
    const calories = (foods.get(key)?.calories ?? 0) * meal.quantity;
    perFood.set(key, (perFood.get(key) ?? 0) + calories);
  }
  let monotony = 0;
  for (const calories of perFood.values()) {
    monotony += Math.max(0, calories / target.calories - MAX_FOOD_SHARE) ** 2;
  }
  const fatShare = (total.fats * 9) / target.calories;
  const unusual = meals.filter((meal) => !usual.has(slotKey(meal))).length;

  return (
    // Reaching the targets matters far more than an even spread.
    10 * (calorieGap ** 2 + proteinShort ** 2) +
    0.25 * proteinOver ** 2 +
    lopsided +
    4 * monotony +
    4 * Math.max(0, fatShare - MAX_FAT_SHARE) ** 2 +
    // Prefer foods the plan already serves at this meal (no rice at snack time).
    0.003 * unusual +
    // Prefer changing a portion over adding another food.
    0.0002 * meals.length
  );
}

function mergeDuplicates(meals: AiDietMeal[]): AiDietMeal[] {
  const merged = new Map<string, AiDietMeal>();
  for (const meal of meals) {
    const key = slotKey(meal);
    const existing = merged.get(key);
    if (existing) existing.quantity += meal.quantity;
    else merged.set(key, { ...meal });
  }
  return [...merged.values()];
}

type Change = (meals: AiDietMeal[]) => AiDietMeal[];

/** Matches by meal and food, so a change still applies after another one. */
function addHalfServing(item: Omit<AiDietMeal, 'quantity'>): Change {
  const key = slotKey({ ...item, quantity: STEP });
  return (meals) =>
    meals.some((m) => slotKey(m) === key)
      ? meals.map((m) =>
          slotKey(m) === key ? { ...m, quantity: m.quantity + STEP } : m,
        )
      : [...meals, { ...item, quantity: STEP }];
}

function increaseOptions(
  meals: AiDietMeal[],
  foods: Map<string, FoodMacros>,
  pool: string[],
  types: AiDietMeal['mealType'][],
): Change[] {
  const options: Change[] = [];
  for (const meal of meals) {
    const food = foods.get(keyOf(meal.foodName));
    if (food && meal.quantity + STEP <= maxServings(food)) {
      options.push(addHalfServing(meal));
    }
  }
  for (const mealType of types) {
    const slot = meals.filter((m) => m.mealType === mealType);
    if (slot.length >= MAX_FOODS_PER_MEAL) continue;
    const used = new Set(slot.map((m) => keyOf(m.foodName)));
    for (const foodName of pool) {
      if (used.has(keyOf(foodName)) || !foods.has(keyOf(foodName))) continue;
      options.push(
        addHalfServing({ dayNumber: meals[0].dayNumber, mealType, foodName }),
      );
    }
  }
  return options;
}

/** Drops a food at zero, but never the last food of a meal. */
function decreaseOptions(meals: AiDietMeal[]): Change[] {
  return meals
    .filter(
      (meal) =>
        meal.quantity > STEP ||
        meals.filter((m) => m.mealType === meal.mealType).length > 1,
    )
    .map((meal) => {
      const key = slotKey(meal);
      return (current) =>
        current.flatMap((m) => {
          if (slotKey(m) !== key) return [m];
          return m.quantity > STEP
            ? [{ ...m, quantity: m.quantity - STEP }]
            : [];
        });
    });
}

/**
 * Models are poor at arithmetic, so portions are settled here: repeatedly take
 * the single change (portion up/down, one more food from `pool`, or a swap) that
 * brings the day closest to its targets, until nothing helps.
 */
export function balanceDay(
  meals: AiDietMeal[],
  foods: Map<string, FoodMacros>,
  pool: string[],
  target: DayTarget,
  usual: Set<string> = new Set(meals.map(slotKey)),
): AiDietMeal[] {
  let current = mergeDuplicates(meals).map((meal) => {
    const food = foods.get(keyOf(meal.foodName));
    if (!food) return meal;
    const rounded = Math.round(meal.quantity / STEP) * STEP;
    return {
      ...meal,
      quantity: Math.min(maxServings(food), Math.max(STEP, rounded)),
    };
  });
  let best = cost(current, foods, target, usual);
  const types = [...new Set(current.map((m) => m.mealType))];

  for (let step = 0; step < 200; step++) {
    let next: AiDietMeal[] | null = null;
    const consider = (candidate: AiDietMeal[]) => {
      const value = cost(candidate, foods, target, usual);
      if (value < best - 1e-9) {
        best = value;
        next = candidate;
      }
    };

    const increases = increaseOptions(current, foods, pool, types);
    const decreases = decreaseOptions(current);
    increases.forEach((increase) => consider(increase(current)));
    decreases.forEach((decrease) => {
      const reduced = decrease(current);
      consider(reduced);
      // Swaps: trade half a serving of one food for half of another.
      increases.forEach((increase) => consider(increase(reduced)));
    });

    if (!next) break;
    current = next;
  }
  return current;
}

/** Balances every day, adding only foods the plan itself already uses. */
export function balancePlan(
  meals: AiDietMeal[],
  catalog: FoodMacros[],
  target: DayTarget,
) {
  const foods = new Map(catalog.map((food) => [keyOf(food.name), food]));
  const pool = [
    ...new Set(meals.map((m) => foods.get(keyOf(m.foodName))?.name)),
  ].filter((name): name is string => Boolean(name));
  const usual = new Set(meals.map(slotKey));
  const dayNumbers = [...new Set(meals.map((m) => m.dayNumber))].sort(
    (a, b) => a - b,
  );
  return dayNumbers.map((dayNumber) => {
    const balanced = balanceDay(
      meals.filter((m) => m.dayNumber === dayNumber),
      foods,
      pool,
      target,
      usual,
    );
    return { dayNumber, meals: balanced, total: sumMeals(balanced, foods) };
  });
}
