import {
  resolveFoodServing,
  type FoodServingInput,
} from '../../../shared/utils/food-amount.util';

export type EatenText = {
  count: number | null;
  /** Null when the number counts pieces, bowls and so on. */
  unit: 'g' | 'ml' | null;
  name: string;
};

const UNITS: Record<string, { unit: 'g' | 'ml'; factor: number }> = {
  g: { unit: 'g', factor: 1 },
  gm: { unit: 'g', factor: 1 },
  gms: { unit: 'g', factor: 1 },
  gram: { unit: 'g', factor: 1 },
  grams: { unit: 'g', factor: 1 },
  kg: { unit: 'g', factor: 1000 },
  ml: { unit: 'ml', factor: 1 },
  l: { unit: 'ml', factor: 1000 },
  litre: { unit: 'ml', factor: 1000 },
  litres: { unit: 'ml', factor: 1000 },
  liter: { unit: 'ml', factor: 1000 },
  liters: { unit: 'ml', factor: 1000 },
};

/** "3 sattu ke parathe" -> 3 of "sattu ke parathe"; "250g curd" -> 250 g. */
export function parseEatenText(text: string): EatenText {
  const clean = text.trim().replace(/^half\s+/i, '0.5 ');
  const match = clean.match(/^(\d+(?:[.,]\d+)?)\s*(.+)$/);
  if (!match) return { count: null, unit: null, name: clean };

  const count = Number(match[1].replace(',', '.'));
  const [first, ...rest] = match[2].split(/\s+/);
  const measure = UNITS[first.toLowerCase()];
  if (measure && rest.length > 0) {
    return {
      count: count * measure.factor,
      unit: measure.unit,
      name: rest.join(' '),
    };
  }
  return { count, unit: null, name: match[2] };
}

const FILLER = new Set(
  (
    'k ke ki ka of the a an some ' +
    'piece pieces pc pcs bowl bowls katori plate plates glass glasses cup cups'
  ).split(' '),
);

/** Same key for spellings of one food: paratha, parathas and parathe. */
export function foodNameKey(name: string): string {
  const words = parseEatenText(name)
    .name.toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !FILLER.has(word))
    .map((word) =>
      word.length > 3 ? word.replace(/s$/, '').replace(/[aeiy]$/, '') : word,
    );
  return [...new Set(words)].sort().join(' ');
}

/** How many servings of `food` were eaten, or null when the units differ. */
export function servingsFor(
  food: FoodServingInput,
  count: number | null,
  unit: 'g' | 'ml' | null,
): number | null {
  if (count == null) return 1;
  const serving = resolveFoodServing(food);
  if (unit) {
    return serving.servingUnit === unit ? count / serving.servingAmount : null;
  }
  return serving.servingUnit === 'piece'
    ? count / serving.servingAmount
    : count;
}
