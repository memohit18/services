import { nameMatchesAllergy } from './allergies';

/** The verified foods in the catalog, plus dishes people add themselves. */
const FOODS = [
  ...['Almonds', 'Besan Chilla', 'Chaas', 'Chana', 'Chicken Breast', 'Curd'],
  ...['Egg', 'Fish', 'Ghee', 'Idli', 'Masoor Dal', 'Milk', 'Oats', 'Paneer'],
  ...['Peanut Butter', 'Peanuts', 'Poha', 'Potato', 'Rajma', 'Rice', 'Roti'],
  ...['Soya Chunks', 'Soya Milk', 'Soya Tofu', 'Upma', 'Whole Wheat Bread'],
  ...['Badam Milk', 'Omelette', 'Prawn Curry', 'Vegan Cheese'],
];
const DAIRY = [
  ...['Chaas', 'Curd', 'Ghee', 'Masoor Dal', 'Milk', 'Paneer'],
  ...['Whole Wheat Bread', 'Badam Milk'],
];
const NUTS = ['Almonds', 'Peanut Butter', 'Peanuts', 'Badam Milk'];
const GLUTEN = ['Oats', 'Roti', 'Upma', 'Whole Wheat Bread'];

describe('allergens a food name does not mention', () => {
  it.each([
    ['dairy', DAIRY],
    ['Lactose intolerant', DAIRY],
    ['curd, paneer', DAIRY],
    ['Nuts', NUTS],
    ['groundnuts', ['Peanut Butter', 'Peanuts']],
    ['Gluten (celiac)', GLUTEN],
    ['wheat', GLUTEN],
    ['soy milk', ['Soya Chunks', 'Soya Milk', 'Soya Tofu']],
    ['eggs', ['Egg', 'Omelette']],
    ['seafood', ['Fish', 'Prawn Curry']],
    ['shellfish', ['Prawn Curry']],
    ['chickpeas', ['Besan Chilla', 'Chana']],
  ])('%s blocks %j', (allergies, blocked) => {
    expect(FOODS.filter((name) => nameMatchesAllergy(name, allergies))).toEqual(
      FOODS.filter((name) => blocked.includes(name)),
    );
  });

  it.each(['none', 'None known', 'N/A', 'no', '', null, 'pollen, dust'])(
    'blocks nothing for "%s"',
    (allergies) => {
      expect(
        FOODS.filter((name) => nameMatchesAllergy(name, allergies)),
      ).toEqual([]);
    },
  );
});
