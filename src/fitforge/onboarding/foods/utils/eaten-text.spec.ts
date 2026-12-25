import { foodNameKey, parseEatenText, servingsFor } from './eaten-text';

describe('eaten text', () => {
  it.each([
    ['3 sattu ke parathe', { count: 3, unit: null, name: 'sattu ke parathe' }],
    ['250g curd', { count: 250, unit: 'g', name: 'curd' }],
    ['0.5 litre milk', { count: 500, unit: 'ml', name: 'milk' }],
    ['1,5 kg grapes', { count: 1500, unit: 'g', name: 'grapes' }],
    ['3 grapes', { count: 3, unit: null, name: 'grapes' }],
    ['2 lassi', { count: 2, unit: null, name: 'lassi' }],
    ['half roti', { count: 0.5, unit: null, name: 'roti' }],
    ['poha', { count: null, unit: null, name: 'poha' }],
  ])('reads "%s"', (text, expected) => {
    expect(parseEatenText(text)).toEqual(expected);
  });

  it('matches spellings of the same food', () => {
    const saved = foodNameKey('Sattu Paratha');
    expect(foodNameKey('sattu ke parathe')).toBe(saved);
    expect(foodNameKey('3 sattu k parathas')).toBe(saved);
    expect(foodNameKey('2 bowls of dal')).toBe(foodNameKey('Dal'));
  });

  it('keeps different foods apart', () => {
    expect(foodNameKey('chai')).not.toBe(foodNameKey('chia'));
    expect(foodNameKey('Paneer Paratha')).not.toBe(foodNameKey('Paratha'));
    expect(foodNameKey('roti and dal')).not.toBe(foodNameKey('roti dal'));
  });

  it('turns the amount into servings of the food', () => {
    const roti = { name: 'Roti', servingAmount: 1, servingUnit: 'piece' };
    const idli = { name: 'Idli', servingAmount: 2, servingUnit: 'piece' };
    const curd = { name: 'Curd', servingAmount: 100, servingUnit: 'g' };
    expect(servingsFor(roti, 3, null)).toBe(3);
    expect(servingsFor(idli, 3, null)).toBe(1.5);
    expect(servingsFor(curd, 250, 'g')).toBe(2.5);
    expect(servingsFor(curd, 2, null)).toBe(2);
    expect(servingsFor(roti, null, null)).toBe(1);
    // Grams of something counted in pieces: no safe answer.
    expect(servingsFor(roti, 250, 'g')).toBeNull();
  });
});
