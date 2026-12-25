import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { FoodLookupService } from './food-lookup.service';

const AI_PARATHA = {
  isFood: true,
  name: 'Sattu Paratha',
  category: 'breakfast',
  dietType: 'vegetarian',
  servingSize: '1 piece (90 g)',
  servingAmount: 1,
  servingUnit: 'piece',
  quantity: 1,
  calories: 250,
  protein: 8,
  carbs: 36,
  fats: 8,
  note: 'Medium size with 1 tsp oil',
};
const saved = (name: string, extra = {}) => ({
  id: name,
  name,
  servingSize: '1 piece',
  servingAmount: 1,
  servingUnit: 'piece',
  isCustom: true,
  ...extra,
});

function setup(foods: unknown[], answer: unknown = AI_PARATHA) {
  const generateJson = jest.fn().mockResolvedValue(answer);
  const service = new FoodLookupService(
    { findAllAccessible: jest.fn().mockResolvedValue(foods) } as never,
    { isConfigured: () => true, generateJson } as never,
  );
  return { generateJson, lookUp: (text: string) => service.lookUp('u1', text) };
}

describe('FoodLookupService', () => {
  it('uses a saved food without asking the AI', async () => {
    const { lookUp, generateJson } = setup([saved('Sattu Paratha')]);
    expect(await lookUp('3 sattu k parathe')).toMatchObject({
      source: 'list',
      quantity: 3,
      food: { id: 'Sattu Paratha' },
    });
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('prefers the food the user added themself', async () => {
    const { lookUp } = setup([
      saved('Poha', { id: 'catalog', isCustom: false }),
      saved('Poha', { id: 'mine' }),
    ]);
    expect((await lookUp('poha')).food).toMatchObject({ id: 'mine' });
  });

  it('asks the AI for one serving and keeps the count that was typed', async () => {
    const { lookUp } = setup([saved('Roti')]);
    expect(await lookUp('3 sattu ke parathe')).toMatchObject({
      source: 'ai',
      quantity: 3,
      note: 'Medium size with 1 tsp oil',
      food: { name: 'Sattu Paratha', calories: 250, category: 'breakfast' },
    });
  });

  it('finds a saved food by the name the AI gives it', async () => {
    const { lookUp } = setup([saved('Sattu Paratha')]);
    expect(await lookUp('2 sattoo parantha')).toMatchObject({
      source: 'list',
      quantity: 2,
    });
  });

  it('asks to check the amount when the units differ', async () => {
    const { lookUp } = setup([saved('Roti')]);
    const result = await lookUp('250 g roti');
    expect(result.quantity).toBe(1);
    expect(result.note).toContain('1 piece');
  });

  it('flags calories that do not match the macros', async () => {
    const { lookUp } = setup([], { ...AI_PARATHA, calories: 600 });
    expect((await lookUp('sattu paratha')).note).toContain('Check these');
  });

  it.each([
    [{ ...AI_PARATHA, calories: null }],
    [{ ...AI_PARATHA, protein: 'lots' }],
    [{ ...AI_PARATHA, calories: 90000 }],
    [null],
  ])('refuses unusable numbers instead of saving zero', async (answer) => {
    const { lookUp } = setup([], answer);
    await expect(lookUp('sattu paratha')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('refuses things that are not food', async () => {
    const { lookUp } = setup([], { isFood: false });
    await expect(lookUp('my homework')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
