import type { DayTarget } from './meal-balancer';

const CALORIE_TOLERANCE = 0.1;
const MIN_PROTEIN_SHARE = 0.9;
const CARBS_FATS_TOLERANCE = 0.2;

/**
 * Limits for the closest plan on offer when the foods someone can eat do not
 * reach their targets. Calories are never relaxed.
 */
const CLOSEST_MIN_PROTEIN_SHARE = 0.6;
const CLOSEST_CARBS_FATS_TOLERANCE = 0.5;

const off = (value: number, target: number) =>
  Math.abs(value - target) / Math.max(1, target);

/** Which targets these totals miss by more than a plan normally may. */
export function missedTargets(
  total: DayTarget,
  target: DayTarget,
): (keyof DayTarget)[] {
  const missed: Record<keyof DayTarget, boolean> = {
    calories: off(total.calories, target.calories) > CALORIE_TOLERANCE,
    protein: total.protein < target.protein * MIN_PROTEIN_SHARE,
    carbs: off(total.carbs, target.carbs) > CARBS_FATS_TOLERANCE,
    fats: off(total.fats, target.fats) > CARBS_FATS_TOLERANCE,
  };
  return (Object.keys(missed) as (keyof DayTarget)[]).filter(
    (key) => missed[key],
  );
}

export function isCloseEnough(total: DayTarget, target: DayTarget): boolean {
  return (
    off(total.calories, target.calories) <= CALORIE_TOLERANCE &&
    total.protein >= target.protein * CLOSEST_MIN_PROTEIN_SHARE &&
    off(total.carbs, target.carbs) <= CLOSEST_CARBS_FATS_TOLERANCE &&
    off(total.fats, target.fats) <= CLOSEST_CARBS_FATS_TOLERANCE
  );
}

/** How far a day is from its targets, to compare plans. Lower is better. */
export function distance(total: DayTarget, target: DayTarget): number {
  return (
    off(total.calories, target.calories) +
    // Protein above the target is not a shortfall.
    2 * off(Math.min(total.protein, target.protein), target.protein) +
    off(total.carbs, target.carbs) +
    off(total.fats, target.fats)
  );
}

const LABELS: Record<keyof DayTarget, (grams: number) => string> = {
  calories: (value) => `${value} kcal`,
  protein: (value) => `${value} g of protein`,
  carbs: (value) => `${value} g of carbs`,
  fats: (value) => `${value} g of fat`,
};

/** Says where a plan's daily average misses its targets, or null. */
export function targetNote(
  items: Array<{ dayNumber: number } & DayTarget>,
  target: DayTarget,
): string | null {
  const days = new Set(items.map((item) => item.dayNumber)).size;
  if (days === 0) return null;
  const average = (key: keyof DayTarget) =>
    Math.round(items.reduce((sum, item) => sum + item[key], 0) / days);
  const total = {
    calories: average('calories'),
    protein: average('protein'),
    carbs: average('carbs'),
    fats: average('fats'),
  };
  // A target of 0 means that none was set.
  const missed = missedTargets(total, target).filter((key) => target[key] > 0);
  if (missed.length === 0) return null;
  const list = (from: DayTarget) =>
    missed
      .map((key) => LABELS[key](from[key]))
      .join(', ')
      .replace(/, ([^,]*)$/, ' and $1');
  return `This plan averages ${list(total)} a day. Your target is ${list(target)}.`;
}
