import {
  isBlockedFood,
  nameMatchesAllergy,
  nameMatchesRestriction,
} from './allergies';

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

describe('isBlockedFood', () => {
  const oats = { id: '1', name: 'Oats Cooked' };

  it('blocks allergies, similar names and the exact restricted food', () => {
    expect(isBlockedFood(oats, 'oat', [])).toBe(true);
    expect(isBlockedFood(oats, null, [{ id: '2', name: 'Oats' }])).toBe(true);
    const khichdi = { id: '3', name: 'खिचड़ी' };
    expect(isBlockedFood(khichdi, null, [khichdi])).toBe(true);
    expect(isBlockedFood(oats, 'peanuts', [khichdi])).toBe(false);
  });
});
