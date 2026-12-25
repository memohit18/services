import { suggestProteinSide } from './protein-side';

describe('suggestProteinSide', () => {
  it.each([
    ['vegetarian', null, [], 'Greek yogurt or paneer'],
    ['non_vegetarian', 'peanuts', [], 'Greek yogurt or paneer'],
    ['vegan', null, [], 'tofu or chana'],
    ['vegan', 'soy', [], 'chana or rajma'],
    ['vegetarian', 'dairy', [], 'tofu or chana'],
    ['vegetarian', 'Lactose', [], 'tofu or chana'],
    ['vegetarian', null, ['Paneer'], 'Greek yogurt or tofu'],
    ['vegan', 'soy, legumes', [], 'a protein-rich food that suits you'],
  ])('%s, allergic to %s, restricting %j: %s', (diet, allergies, no, side) => {
    expect(suggestProteinSide(diet, allergies, no)).toBe(side);
  });
});
