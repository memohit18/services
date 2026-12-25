import { ALLERGENS, PLANT_BASED_NAMES } from './allergens';

/** Splits free-text allergies ("Peanuts, egg and soy") into singular search terms. */
function allergyTerms(allergies?: string | null): string[] {
  return (allergies ?? '')
    .toLowerCase()
    .split(/[,;/&\n]|\band\b/)
    .map((term) => term.trim().replace(/s$/, ''))
    .filter((term) => term.length >= 3 && term !== 'none');
}

export function hasAllergies(allergies?: string | null): boolean {
  return allergyTerms(allergies).length > 0;
}

const singularWords = (name: string) =>
  name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => word.replace(/s$/, ''));

/**
 * Restricting "Oats" also blocks "Oats Cooked". Whole words only, so "Egg"
 * does not block "Eggplant".
 */
export function nameMatchesRestriction(
  foodName: string,
  restrictedFoods: string[],
): boolean {
  const name = ` ${singularWords(foodName).join(' ')} `;
  return restrictedFoods.some((restricted) => {
    const words = singularWords(restricted).join(' ');
    return words.length > 0 && name.includes(` ${words} `);
  });
}

const includesAny = (words: string[], wanted: string[]) =>
  wanted.some((word) => words.includes(word.replace(/s$/, '')));

/** True for foods that contain an allergen their name may not mention. */
function containsAllergen(foodName: string, allergies: string): boolean {
  // "soya milk" -> "soya", so that it does not count as dairy.
  const wordsIn = (text: string) =>
    singularWords(text.toLowerCase().replace(PLANT_BASED_NAMES, '$1$3'));
  const typed = wordsIn(allergies);
  const words = wordsIn(foodName);
  return ALLERGENS.some(
    ({ terms, foods }) =>
      includesAny(typed, terms) && includesAny(words, foods),
  );
}

/**
 * True when a food's name mentions an allergy, or is known to contain it.
 * Unusual allergens and dishes are not listed, so AI prompts must list
 * allergies too.
 */
export function nameMatchesAllergy(
  foodName: string,
  allergies?: string | null,
): boolean {
  const name = foodName.toLowerCase();
  return (
    allergyTerms(allergies).some((term) => name.includes(term)) ||
    containsAllergen(foodName, allergies ?? '')
  );
}

type NamedFood = { id: string; name: string };

/** The one check for foods the app picks: allergies and restricted foods. */
export function isBlockedFood(
  food: NamedFood,
  allergies: string | null | undefined,
  blockedFoods: NamedFood[],
): boolean {
  return (
    // Names in other scripts have no words to compare, so match the food too.
    blockedFoods.some(({ id }) => id === food.id) ||
    nameMatchesAllergy(food.name, allergies) ||
    nameMatchesRestriction(
      food.name,
      blockedFoods.map(({ name }) => name),
    )
  );
}
