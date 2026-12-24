const EATEN = ['completed', 'replaced', 'partial'];

export type MealStatus = 'completed' | 'skipped' | 'partial' | 'pending';

/**
 * Status of one meal (breakfast, lunch...) from the statuses of its foods.
 * It is completed once every food is logged and at least one was eaten.
 */
export function resolveMealStatus(statuses: string[]): MealStatus {
  const eaten = statuses.filter((s) => EATEN.includes(s)).length;
  const skipped = statuses.filter((s) => s === 'skipped').length;
  if (eaten + skipped === 0) return 'pending';
  if (eaten + skipped < statuses.length) return 'partial';
  return eaten > 0 ? 'completed' : 'skipped';
}

/** Counts meals rather than foods, so a three-food breakfast is one meal. */
export function countMeals(
  planned: { id: string; mealType: string }[],
  logs: { mealPlanItemId: string | null; mealType: string; status: string }[],
) {
  const plannedIds = new Set(planned.map((item) => item.id));
  const statusById = new Map(
    logs.map((log) => [log.mealPlanItemId, log.status]),
  );
  const mealTypes = new Set([...planned, ...logs].map((m) => m.mealType));

  const counts = { assigned: mealTypes.size, completed: 0, skipped: 0 };
  for (const mealType of mealTypes) {
    // Logs from a plan replaced earlier today still count for their meal.
    const earlier = logs
      .filter((l) => l.mealType === mealType)
      .filter((l) => !l.mealPlanItemId || !plannedIds.has(l.mealPlanItemId))
      .map((l) => l.status);
    const today = planned
      .filter((item) => item.mealType === mealType)
      .map((item) => statusById.get(item.id) ?? 'pending');
    const status =
      resolveMealStatus(earlier) === 'completed'
        ? 'completed'
        : resolveMealStatus(today.length > 0 ? today : earlier);
    if (status === 'completed') counts.completed += 1;
    if (status === 'skipped') counts.skipped += 1;
  }
  return counts;
}
