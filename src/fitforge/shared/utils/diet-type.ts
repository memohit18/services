/** Food labels each diet may eat. A diet that is not listed eats everything. */
const ALLOWED_LABELS: Record<string, string[]> = {
  vegan: ['vegan'],
  vegetarian: ['vegan', 'vegetarian'],
  eggetarian: ['vegan', 'vegetarian', 'eggetarian'],
};

/**
 * Whether someone on `dietType` may eat a food labelled `foodLabel`. A food
 * without a label may contain dairy, so it is never offered to a vegan.
 */
export function dietAllowsFood(
  dietType: string | null | undefined,
  foodLabel: string | null | undefined,
): boolean {
  const allowed = ALLOWED_LABELS[dietType ?? ''];
  if (!allowed) return true;
  return foodLabel ? allowed.includes(foodLabel) : dietType !== 'vegan';
}

/** The same rule as {@link dietAllowsFood}, for a FoodMaster query. */
export function dietTypeWhere(dietType: string | null | undefined): {
  OR?: Array<{ dietType: { in: string[] } | null }>;
} {
  const allowed = ALLOWED_LABELS[dietType ?? ''];
  if (!allowed) return {};
  const labelled = { dietType: { in: allowed } };
  return {
    OR: dietType === 'vegan' ? [labelled] : [labelled, { dietType: null }],
  };
}
