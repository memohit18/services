import { nameMatchesAllergy } from './allergies';

describe('nameMatchesAllergy', () => {
  it.each([
    ['Peanut Butter', 'Peanuts, egg and soy', true],
    ['Boiled Egg', 'peanuts, eggs', true],
    ['Rice', 'peanuts, eggs', false],
    ['Rice', 'None', false],
    ['Rice', null, false],
  ])('%s with "%s" -> %s', (food, allergies, expected) => {
    expect(nameMatchesAllergy(food, allergies)).toBe(expected);
  });
});
