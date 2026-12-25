export type FoodGroup =
  | 'grain'
  | 'breakfast'
  | 'pulse'
  | 'protein'
  | 'dairy'
  | 'fruit'
  | 'nut'
  | 'spread'
  | 'starch'
  | 'sabzi';

export type FoodRule = {
  group?: FoodGroup;
  /** Smallest change in servings: 1 for eggs, roti and fruit. */
  step: number;
  perMeal: number;
  perDay: number;
  /** Grams per serving (USDA); the catalog has no fibre column. */
  fibre: number;
};

const rule = (
  group: FoodGroup | undefined,
  step: number,
  perMeal: number,
  perDay: number,
  fibre = 0,
): FoodRule => ({ group, step, perMeal, perDay, fibre });

/** Limits are in catalog servings, e.g. paneer 1.5 = 150 g, milk 2 = 500 ml. */
const RULES: Record<string, FoodRule> = {
  rice: rule('grain', 0.5, 3, 5, 0.4),
  roti: rule('grain', 1, 4, 7, 2),
  'whole wheat bread': rule('breakfast', 1, 2, 2, 3.4),
  poha: rule('breakfast', 0.5, 2, 2, 0.1),
  upma: rule('breakfast', 0.5, 2, 2, 2),
  idli: rule('breakfast', 1, 3, 3, 1.5),
  'besan chilla': rule('breakfast', 1, 2, 2, 4.3),
  oats: rule('breakfast', 0.5, 1, 1, 10),
  'masoor dal': rule('pulse', 0.5, 1.5, 2, 11.9),
  'moong dal': rule('pulse', 0.5, 1.5, 2, 11.4),
  'toor dal': rule('pulse', 0.5, 1.5, 2, 10),
  chana: rule('pulse', 0.5, 1.5, 1.5, 11.4),
  rajma: rule('pulse', 0.5, 1.5, 1.5, 11.1),
  'soya chunks': rule('pulse', 0.5, 1.5, 1.5, 5.3),
  'chicken breast': rule('protein', 0.5, 2, 2.5),
  fish: rule('protein', 0.5, 2, 2),
  paneer: rule('protein', 0.5, 1, 1.5),
  'soya tofu': rule('protein', 0.5, 1.5, 2, 1),
  egg: rule(undefined, 1, 3, 4),
  milk: rule('dairy', 0.5, 1.5, 2),
  'soya milk': rule('dairy', 0.5, 1.5, 2, 1),
  curd: rule('dairy', 0.5, 2, 3),
  chaas: rule('dairy', 1, 1, 2),
  banana: rule('fruit', 1, 2, 2, 3.1),
  apple: rule('fruit', 1, 1, 1, 4.4),
  guava: rule('fruit', 1, 2, 2, 5.4),
  peanuts: rule('nut', 0.5, 1, 1.5, 2.5),
  'peanut butter': rule('spread', 1, 2, 2, 0.8),
  almonds: rule('nut', 1, 1, 2, 1.6),
  ghee: rule(undefined, 1, 1, 2),
  potato: rule('starch', 0.5, 2, 2, 2.7),
  'sweet potato': rule('starch', 0.5, 2, 2, 3.8),
  'palak sabzi': rule('sabzi', 1, 2, 2, 2.4),
  'gobhi sabzi': rule('sabzi', 1, 2, 2, 2.3),
  'bhindi sabzi': rule('sabzi', 1, 2, 2, 2.5),
  salad: rule(undefined, 1, 1, 1, 0.5),
};

/** Daily servings shared by a whole group, e.g. all dals or all fruit. */
export const MAX_GROUP_SERVINGS_PER_DAY: Partial<Record<FoodGroup, number>> = {
  pulse: 2,
  fruit: 3,
};

/** Days a week for one food, so the same dish does not fill the plan. */
const MAX_DAYS_PER_WEEK: Partial<Record<FoodGroup, number>> = {
  breakfast: 2,
  protein: 4,
  pulse: 4,
  dairy: 4,
  nut: 4,
  spread: 3,
  fruit: 5,
  sabzi: 5,
};

/** Days a food may have been served by day `day`, spread through the week. */
export function maxDaysSoFar({ group }: FoodRule, day: number): number {
  const perWeek = group && MAX_DAYS_PER_WEEK[group];
  return perWeek ? Math.ceil((perWeek * day) / 7) : Infinity;
}

/** Roti, rice, poha and similar: one is enough at breakfast. */
export const isStaple = ({ group }: FoodRule) =>
  group === 'grain' || group === 'breakfast';

/** Meals where a food may be added. Groups not listed fit any meal. */
const GROUP_MEALS: Partial<Record<FoodGroup, string[]>> = {
  grain: ['lunch', 'dinner'],
  breakfast: ['breakfast'],
  pulse: ['lunch', 'dinner'],
  sabzi: ['lunch', 'dinner'],
  protein: ['lunch', 'dinner'],
  fruit: ['breakfast', 'snack'],
  nut: ['breakfast', 'snack'],
  spread: ['snack'],
};
/** Only one of these per meal: not two dals or poha with upma. */
const ONE_PER_MEAL: FoodGroup[] = ['breakfast', 'pulse', 'sabzi', 'protein'];

export function canJoinMeal(
  rule: FoodRule,
  mealType: string,
  others: FoodRule[],
): boolean {
  const { group } = rule;
  if (!group) return true;
  if (GROUP_MEALS[group] && !GROUP_MEALS[group].includes(mealType))
    return false;
  if (mealType === 'breakfast' && isStaple(rule) && others.some(isStaple))
    return false;
  return (
    !ONE_PER_MEAL.includes(group) ||
    !others.some((other) => other.group === group)
  );
}

type NamedRule = { key: string; rule: FoodRule };

/**
 * Whether a food the model chose may stay in its meal: no dal or soya at
 * breakfast. Roti, paneer, tofu, and peanut butter on bread are fine there, although
 * the balancer never adds them itself.
 */
export function suitsMeal(
  { key, rule }: NamedRule,
  mealType: string,
  others: NamedRule[],
): boolean {
  const meals = rule.group && GROUP_MEALS[rule.group];
  if (!meals || meals.includes(mealType)) return true;
  if (mealType !== 'breakfast') return false;
  if (key === 'peanut butter') {
    return others.some((other) => /bread|roti/.test(other.key));
  }
  return ['roti', 'paneer', 'soya tofu'].includes(key);
}

const MAIN_MEALS = ['lunch', 'dinner'];

type MealPart = 'grain' | 'protein' | 'vegetable';

function mealPart(key: string, { group }: FoodRule): MealPart | null {
  if (group === 'grain') return 'grain';
  if (group === 'protein' || group === 'pulse' || key === 'egg') {
    return 'protein';
  }
  return group === 'sabzi' || key === 'salad' ? 'vegetable' : null;
}

/** Lunch and dinner need a grain, a protein or dal, and a vegetable. */
export function missingMealParts(mealType: string, foods: NamedRule[]): number {
  if (!MAIN_MEALS.includes(mealType)) return 0;
  const parts = new Set(foods.map(({ key, rule }) => mealPart(key, rule)));
  parts.delete(null);
  return 3 - parts.size;
}

export const foodKey = (name: string) => name.trim().toLowerCase();

/** Foods without their own rule are limited by calories. */
export function foodRule(food: { name: string; calories: number }): FoodRule {
  const known = RULES[foodKey(food.name)];
  if (known) return known;
  const within = (calories: number, max: number) =>
    Math.max(
      0.5,
      Math.min(
        max,
        Math.floor((calories / Math.max(1, food.calories)) * 2) / 2,
      ),
    );
  return {
    step: 0.5,
    perMeal: within(600, 4),
    perDay: within(850, 6),
    fibre: 0,
  };
}
