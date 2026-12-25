import { nameMatchesAllergy, nameMatchesRestriction } from './allergies';
import { dietAllowsFood } from './diet-type';

/** `contains` lists what the name does not reveal, for the allergy check. */
const PROTEIN_SIDES = [
  {
    name: 'Greek yogurt',
    diet: 'vegetarian',
    contains: 'milk dairy lactose curd',
  },
  { name: 'paneer', diet: 'vegetarian', contains: 'milk dairy lactose cheese' },
  { name: 'tofu', diet: 'vegan', contains: 'soy soya soybean' },
  { name: 'chana', diet: 'vegan', contains: 'chickpea legume' },
  { name: 'rajma', diet: 'vegan', contains: 'kidney bean legume' },
];

/** "Greek yogurt or paneer", limited to what this person may eat. */
export function suggestProteinSide(
  dietType: string | null | undefined,
  allergies: string | null | undefined,
  restrictedFoods: string[],
): string {
  const sides = PROTEIN_SIDES.filter(({ name, diet, contains }) => {
    const text = `${name} ${contains}`;
    return (
      dietAllowsFood(dietType, diet) &&
      !nameMatchesAllergy(text, allergies) &&
      !nameMatchesRestriction(text, restrictedFoods)
    );
  });
  return (
    sides
      .slice(0, 2)
      .map(({ name }) => name)
      .join(' or ') || 'a protein-rich food that suits you'
  );
}
