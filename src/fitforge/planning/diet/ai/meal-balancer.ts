import type { AiDietMeal } from './diet-response.schema';
import {
  canJoinMeal,
  foodKey,
  foodRule,
  isStaple,
  maxDaysSoFar,
  MAX_GROUP_SERVINGS_PER_DAY,
  missingMealParts,
  suitsMeal,
  type FoodRule,
} from './food-rules';

export type FoodMacros = {
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
};
export type DayTarget = Omit<FoodMacros, 'name'>;

type MealType = AiDietMeal['mealType'];
type Food = FoodMacros & { key: string; rule: FoodRule };
type Item = { mealType: MealType; food: Food; quantity: number };

const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'snack', 'dinner'];
const MAX_FOODS_PER_MEAL = 5;
const MAX_MEAL_SHARE: Record<MealType, number> = {
  breakfast: 0.28,
  lunch: 0.33,
  snack: 0.18,
  dinner: 0.33,
};
const ALL_MEALS_SHARE = Object.values(MAX_MEAL_SHARE).reduce((a, b) => a + b);

/** Keeps every meal worth sitting down for. */
const MIN_MEAL_SHARE: Record<MealType, number> = {
  breakfast: 0.18,
  lunch: 0.22,
  snack: 0.08,
  dinner: 0.22,
};

/** About 40% above the 14 g per 1,000 kcal guideline. */
const maxFibre = (calories: number) => (calories / 1000) * 20;

const usualKey = (mealType: MealType, food: Food) => `${mealType}|${food.key}`;

function total(items: Item[]): DayTarget {
  const sum = { calories: 0, protein: 0, carbs: 0, fats: 0 };
  for (const { food, quantity } of items) {
    sum.calories += food.calories * quantity;
    sum.protein += food.protein * quantity;
    sum.carbs += food.carbs * quantity;
    sum.fats += food.fats * quantity;
  }
  return sum;
}

const missingParts = (items: Item[]) =>
  [...new Set(items.map((item) => item.mealType))].reduce(
    (sum, mealType) =>
      sum +
      missingMealParts(
        mealType,
        items
          .filter((item) => item.mealType === mealType)
          .map((item) => item.food),
      ),
    0,
  );

/** Foods served too often or at the wrong meal, and second staples at breakfast. */
function awkwardFoods(items: Item[], overused: Set<string>): number {
  const staples = items.filter(
    ({ mealType, food }) => mealType === 'breakfast' && isStaple(food.rule),
  ).length;
  return (
    items.filter(({ food }) => overused.has(food.key)).length +
    items.filter((item) => isMisplaced(item, items)).length +
    Math.max(0, staples - 1)
  );
}

/** Lower is better: distance from the targets plus how unrealistic the day is. */
function cost(
  items: Item[],
  target: DayTarget,
  usual: Set<string>,
  overused: Set<string>,
): number {
  const sum = total(items);
  const gap = (key: keyof DayTarget) =>
    (sum[key] - target[key]) / Math.max(1, target[key]);
  const protein = gap('protein');

  const perMeal = new Map<MealType, number>();
  let unusual = 0;
  let fibre = 0;
  for (const { mealType, food, quantity } of items) {
    perMeal.set(
      mealType,
      (perMeal.get(mealType) ?? 0) + food.calories * quantity,
    );
    fibre += food.rule.fibre * quantity;
    if (!usual.has(usualKey(mealType, food))) unusual += 1;
  }
  // With fewer meals a day, each one may be larger.
  let sharesUsed = 0;
  for (const mealType of perMeal.keys()) sharesUsed += MAX_MEAL_SHARE[mealType];
  const larger = ALL_MEALS_SHARE / Math.max(0.01, sharesUsed);
  let lopsided = 0;
  for (const [mealType, calories] of perMeal) {
    const share = calories / target.calories;
    lopsided +=
      10 * Math.max(0, share - MAX_MEAL_SHARE[mealType] * larger) ** 2 +
      5 * Math.max(0, MIN_MEAL_SHARE[mealType] - share) ** 2;
  }

  return (
    // A grain, protein and vegetable at lunch and dinner outweigh all else.
    missingParts(items) +
    // Calories and protein first, then fat and carbs, then an even spread.
    10 * gap('calories') ** 2 +
    20 * Math.min(0, protein) ** 2 +
    2 * Math.max(0, protein - 0.2) ** 2 +
    3 * gap('fats') ** 2 +
    2 * gap('carbs') ** 2 +
    3 * Math.max(0, fibre / maxFibre(target.calories) - 0.9) ** 2 +
    lopsided +
    0.05 * awkwardFoods(items, overused) +
    // Prefer foods the plan already serves at this meal (no rice at snack time).
    0.003 * unusual +
    // Prefer changing a portion over adding another food.
    0.0002 * items.length
  );
}

/** Servings of this food that still fit today, ignoring `except`. */
function room(items: Item[], mealType: MealType, food: Food, except?: Item) {
  const { perMeal, perDay, group } = food.rule;
  let inMeal = 0;
  let inDay = 0;
  let inGroup = 0;
  for (const item of items) {
    if (item === except) continue;
    if (item.food.rule.group === group) inGroup += item.quantity;
    if (item.food.key !== food.key) continue;
    inDay += item.quantity;
    if (item.mealType === mealType) inMeal += item.quantity;
  }
  const groupLimit = group && MAX_GROUP_SERVINGS_PER_DAY[group];
  return Math.min(
    perMeal - inMeal,
    perDay - inDay,
    groupLimit ? groupLimit - inGroup : Infinity,
  );
}

const isMisplaced = (item: Item, items: Item[]) =>
  !suitsMeal(
    item.food,
    item.mealType,
    items
      .filter((other) => other !== item && other.mealType === item.mealType)
      .map((other) => other.food),
  );

/** Drops foods that do not suit their meal, but never a meal's last food. */
const dropMisplaced = (items: Item[]) =>
  items.reduce(
    (kept, item) =>
      isMisplaced(item, kept) &&
      kept.some((other) => other !== item && other.mealType === item.mealType)
        ? kept.filter((other) => other !== item)
        : kept,
    items,
  );

/** Merges repeats and brings the model's portions within each food's limits. */
function withinLimits(items: Item[]): Item[] {
  const merged: Item[] = [];
  for (const item of items) {
    const { step } = item.food.rule;
    const existing = merged.find(
      (m) => m.mealType === item.mealType && m.food.key === item.food.key,
    );
    const wanted = (existing?.quantity ?? 0) + item.quantity;
    const allowed = room(merged, item.mealType, item.food, existing);
    const quantity = Math.min(
      Math.max(step, Math.round(wanted / step) * step),
      Math.floor(allowed / step) * step,
    );
    if (quantity < step) continue;
    if (existing) existing.quantity = quantity;
    else merged.push({ ...item, quantity });
  }
  // A meal whose foods are all over their limits keeps one, to be swapped.
  for (const item of items) {
    if (merged.some((other) => other.mealType === item.mealType)) continue;
    merged.push({ ...item, quantity: item.food.rule.step });
  }
  return merged;
}

/**
 * Models are poor at arithmetic, so portions are settled here: repeatedly take
 * the single change (portions up or down, or a food from `pool` added or swapped in)
 * that brings the day closest to its targets, until nothing helps.
 */
function balanceDay(
  start: Item[],
  pool: Food[],
  target: DayTarget,
  usual: Set<string>,
  overused: Set<string>,
): Item[] {
  let current = withinLimits(start);
  const mealTypes = [...new Set(current.map((item) => item.mealType))];
  let best = cost(current, target, usual, overused);

  for (let round = 0; round < 200; round++) {
    let next: Item[] | null = null;
    const consider = (candidate: Item[]) => {
      const value = cost(candidate, target, usual, overused);
      if (value < best - 1e-9) {
        best = value;
        next = candidate;
      }
    };
    const increaseAny = (items: Item[]) =>
      items.forEach((item, index) => {
        const { step } = item.food.rule;
        if (room(items, item.mealType, item.food) < step) return;
        const copy = [...items];
        copy[index] = { ...item, quantity: item.quantity + step };
        consider(copy);
      });

    increaseAny(current);
    current.forEach((item, index) => {
      const { step } = item.food.rule;
      const lastInMeal =
        current.filter((other) => other.mealType === item.mealType).length ===
        1;
      if (item.quantity <= step && lastInMeal) return;
      const reduced = [...current];
      if (item.quantity > step) {
        reduced[index] = { ...item, quantity: item.quantity - step };
      } else {
        reduced.splice(index, 1);
      }
      consider(reduced);
      increaseAny(reduced);
    });
    const fits = (items: Item[], mealType: MealType, food: Food) => {
      const meal = items.filter((item) => item.mealType === mealType);
      return (
        meal.length < MAX_FOODS_PER_MEAL &&
        !meal.some((item) => item.food.key === food.key) &&
        canJoinMeal(
          food.rule,
          mealType,
          meal.map((item) => item.food.rule),
        ) &&
        room(items, mealType, food) >= food.rule.step
      );
    };
    for (const food of pool) {
      const { step } = food.rule;
      for (const mealType of mealTypes) {
        if (!fits(current, mealType, food)) continue;
        consider([...current, { mealType, food, quantity: step }]);
      }
      // Replace a whole food with a similar amount of energy from this one.
      current.forEach((item, index) => {
        const { mealType } = item;
        const others = current.filter((_, i) => i !== index);
        if (!fits(others, mealType, food)) return;
        const wanted =
          (item.quantity * item.food.calories) / Math.max(1, food.calories);
        const quantity = Math.min(
          Math.max(step, Math.round(wanted / step) * step),
          Math.floor(room(others, mealType, food) / step) * step,
        );
        consider([...others, { mealType, food, quantity }]);
      });
    }

    if (!next) break;
    current = next;
  }
  return current;
}

const menuOf = (items: Item[]) =>
  items
    .map((item) => usualKey(item.mealType, item.food))
    .sort()
    .join(',');

/** Swaps one food for the least used similar one (another dal, another fruit). */
function swapSimilar(
  items: Item[],
  index: number,
  choices: Food[],
  used: Map<string, number>,
): Item[] {
  const { food, mealType } = items[index];
  if (!food.rule.group) return items;
  const uses = (option: Food) => used.get(option.key) ?? 0;
  const [option] = choices
    .filter(
      (other) =>
        other.rule.group === food.rule.group &&
        !items.some((i) => i.mealType === mealType && i.food.key === other.key),
    )
    .sort((a, b) => uses(a) - uses(b));
  if (!option) return items;
  return items.map((item, i) =>
    i === index ? { ...item, food: option, quantity: 1 } : item,
  );
}

function meetsTargets(
  items: Item[],
  target: DayTarget,
  maxMissingParts = 0,
): boolean {
  const sum = total(items);
  return (
    missingParts(items) <= maxMissingParts &&
    Math.abs(sum.calories / target.calories - 1) <= 0.05 &&
    sum.protein >= target.protein * 0.95 &&
    Math.abs(sum.carbs / target.carbs - 1) <= 0.1 &&
    Math.abs(sum.fats / target.fats - 1) <= 0.1
  );
}

/**
 * Balances every day and replaces repeated menus with similar foods.
 *
 * `onlyPlannedFoods` stops foods the model did not choose from being added.
 * Use it when the user has allergies: names do not reveal every ingredient
 * (paneer contains lactose), so the model may have left a food out on purpose.
 */
export function balancePlan(
  meals: AiDietMeal[],
  catalog: FoodMacros[],
  target: DayTarget,
  options: { onlyPlannedFoods?: boolean } = {},
) {
  const foods = new Map<string, Food>(
    catalog.map((food) => {
      const key = foodKey(food.name);
      return [key, { ...food, key, rule: foodRule(food) }];
    }),
  );
  const planned = meals.flatMap((meal) => {
    const food = foods.get(foodKey(meal.foodName));
    return food ? [{ ...meal, food }] : [];
  });
  const pool = [...new Set(planned.map((item) => item.food))];
  const allowed = options.onlyPlannedFoods ? pool : [...foods.values()];
  const usual = new Set(
    planned.map((item) => usualKey(item.mealType, item.food)),
  );
  const used = new Map<string, number>();
  let overused = new Set<string>();
  const balance = (day: Item[], without?: Food) => {
    const usable = (food: Food) => food !== without;
    const attempt = (start: Item[], avoid: Set<string>) => {
      const improve = (items: Item[], choices: Food[]) =>
        balanceDay(items, choices.filter(usable), target, usual, avoid);
      const items = improve(start, pool);
      return meetsTargets(items, target) && !awkwardFoods(items, avoid)
        ? items
        : improve(items, allowed);
    };

    // Start from less used foods instead of relying on portions to drop them.
    const fresh = allowed.filter(
      (food) => usable(food) && !overused.has(food.key),
    );
    let start = day;
    day.forEach(({ food }, i) => {
      if (overused.has(food.key)) start = swapSimilar(start, i, fresh, used);
    });
    const varied = attempt(start, overused);
    if (overused.size === 0 || meetsTargets(varied, target)) return varied;

    // Reaching the targets matters more than variety.
    const anyFood = new Set<string>();
    const repeated = attempt(day, anyFood);
    return cost(repeated, target, usual, anyFood) <
      cost(varied, target, usual, anyFood)
      ? repeated
      : varied;
  };

  const startMenus = new Set<string>();
  const menus = new Set<string>();
  const dayNumbers = [...new Set(meals.map((meal) => meal.dayNumber))].sort(
    (a, b) => a - b,
  );

  return dayNumbers.map((dayNumber, dayIndex) => {
    overused = new Set(
      [...foods.values()]
        .filter(
          ({ key, rule }) =>
            (used.get(key) ?? 0) >= maxDaysSoFar(rule, dayIndex + 1),
        )
        .map(({ key }) => key),
    );
    let start = dropMisplaced(
      planned
        .filter((item) => item.dayNumber === dayNumber)
        .map(({ mealType, food, quantity }) => ({ mealType, food, quantity })),
    );
    if (startMenus.has(menuOf(start))) {
      start.forEach((_, i) => {
        start = swapSimilar(start, i, allowed, used);
      });
    }
    startMenus.add(menuOf(start));

    let items = balance(start);
    if (menus.has(menuOf(items))) {
      // Balancing led back to an earlier menu, so rebalance without one food.
      for (const { food } of items) {
        const index = start.findIndex((item) => item.food === food);
        const others = allowed.filter((other) => other !== food);
        const varied = balance(
          (index < 0 ? start : swapSimilar(start, index, others, used)).filter(
            (item) => item.food !== food,
          ),
          food,
        );
        // Some catalogs have no vegetable, so only refuse to lose a part.
        if (
          menus.has(menuOf(varied)) ||
          !meetsTargets(varied, target, missingParts(items))
        ) {
          continue;
        }
        items = varied;
        break;
      }
    }
    menus.add(menuOf(items));
    for (const key of new Set(items.map(({ food }) => food.key))) {
      used.set(key, (used.get(key) ?? 0) + 1);
    }

    const sum = total(items);
    return {
      dayNumber,
      meals: MEAL_ORDER.flatMap((type) =>
        items
          .filter((item) => item.mealType === type)
          .map(
            ({ mealType, food, quantity }): AiDietMeal => ({
              dayNumber,
              mealType,
              foodName: food.name,
              quantity,
            }),
          ),
      ),
      total: {
        calories: Math.round(sum.calories),
        protein: Math.round(sum.protein),
        carbs: Math.round(sum.carbs),
        fats: Math.round(sum.fats),
      },
    };
  });
}
