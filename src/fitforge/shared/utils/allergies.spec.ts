import { nameMatchesAllergy, nameMatchesRestriction } from './allergies';

describe('nameMatchesAllergy', () => {
  it.each([
    ['Peanut Butter', 'Peanuts, egg and soy', true],
    ['Boiled Egg', 'peanuts, eggs', true],
    ['Soya Tofu', 'soy', true],
    ['Soya Milk', 'Soya', true],
    ['Rice', 'peanuts, eggs', false],
    ['Rice', 'None', false],
    ['Rice', null, false],
  ])('%s with "%s" -> %s', (food, allergies, expected) => {
    expect(nameMatchesAllergy(food, allergies)).toBe(expected);
  });
});

describe('nameMatchesRestriction', () => {
  it('blocks foods containing the restricted food as whole words', () => {
    expect(nameMatchesRestriction('Oats Cooked', ['Oats'])).toBe(true);
    expect(nameMatchesRestriction('Peanut Butter', ['Peanuts'])).toBe(true);
    expect(nameMatchesRestriction('Eggplant', ['Egg'])).toBe(false);
    expect(nameMatchesRestriction('Fish', ['Chicken Breast'])).toBe(false);
  });
});
