/** Splits free-text allergies ("Peanuts, egg and soy") into singular search terms. */
function allergyTerms(allergies?: string | null): string[] {
  return (allergies ?? '')
    .toLowerCase()
    .split(/[,;/&\n]|\band\b/)
    .map((term) => term.trim().replace(/s$/, ''))
    .filter((term) => term.length >= 3 && term !== 'none');
}

/**
 * True when a food's name mentions an allergy. Names cannot reveal every
 * ingredient (paneer contains lactose), so AI prompts must list allergies too.
 */
export function nameMatchesAllergy(
  foodName: string,
  allergies?: string | null,
): boolean {
  const name = foodName.toLowerCase();
  return allergyTerms(allergies).some((term) => name.includes(term));
}
