import { NotFoundException } from '@nestjs/common';
import { MealTrackingService } from './meal-tracking.service';

const food = (id: string, name: string, extra = {}) => ({
  id,
  name,
  servingSize: '1 piece',
  servingAmount: 1,
  servingUnit: 'piece',
  calories: 100,
  protein: 3,
  carbs: 20,
  fats: 1,
  imageUrl: null,
  imageCredit: null,
  ...extra,
});
const roti = food('roti', 'Roti');
const paratha = food('paratha', 'Sattu Paratha', {
  calories: 250,
  protein: 8,
  carbs: 36,
  fats: 8,
  imageUrl: 'https://cdn/paratha.webp',
});
const item = (id: string, planned = roti) => ({
  id,
  mealPlanId: 'plan',
  dayNumber: 1,
  mealType: 'breakfast',
  foodId: planned.id,
  food: planned,
  quantity: 1,
  calories: planned.calories,
  protein: planned.protein,
  carbs: planned.carbs,
  fats: planned.fats,
});

function setup({
  logs = [] as unknown[],
  extras = [] as unknown[],
  rest = [] as unknown[],
  isInList = true,
} = {}) {
  const logRepository = {
    findTodayForItems: jest.fn().mockResolvedValue(logs),
    findExtras: jest.fn().mockResolvedValue(extras),
    upsertTodayStatus: jest.fn().mockResolvedValue({ id: 'log' }),
    create: jest.fn().mockResolvedValue({ id: 'extra' }),
    findLatestForItemOnDay: jest.fn().mockResolvedValue({ id: 'log' }),
    deleteTodayForItem: jest.fn(),
    deleteExtra: jest.fn().mockResolvedValue(true),
  };
  const itemRepository = {
    findByIdForUser: jest.fn((id: string) =>
      Promise.resolve(id === 'item' ? item('item') : null),
    ),
    create: jest.fn(),
  };
  const rebuildForDate = jest.fn();
  const service = new MealTrackingService(
    {
      foodMaster: {
        findFirst: jest.fn().mockResolvedValue(isInList ? paratha : null),
      },
      mealPlanItem: { findMany: jest.fn().mockResolvedValue(rest) },
      dietPlan: { findUnique: jest.fn().mockResolvedValue(null) },
    } as never,
    {
      findActive: jest.fn().mockResolvedValue({
        id: 'plan',
        startDate: new Date(),
        items: [item('item')],
      }),
    } as never,
    itemRepository as never,
    logRepository as never,
    { del: jest.fn() } as never,
    { rebuildForDate } as never,
  );
  return { service, logRepository, itemRepository, rebuildForDate };
}

describe('MealTrackingService', () => {
  it('replaces a food however different its nutrition is', async () => {
    const { service, logRepository } = setup();
    await service.replace('u1', 'item', { foodId: 'paratha', quantity: 3 });
    expect(logRepository.upsertTodayStatus).toHaveBeenCalledTimes(1);
    expect(logRepository.upsertTodayStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'replaced',
        replacementFoodId: 'paratha',
        actualCalories: 750,
        actualProtein: 24,
        consumedQuantity: 3,
      }),
    );
  });

  it('can skip the rest of that meal in the same step', async () => {
    const { service, logRepository } = setup({
      rest: [{ id: 'milk', foodId: 'milk' }],
    });
    await service.replace('u1', 'item', { foodId: 'paratha', skipRest: true });
    expect(logRepository.upsertTodayStatus).toHaveBeenCalledWith(
      expect.objectContaining({ mealPlanItemId: 'milk', status: 'skipped' }),
    );
  });

  it('undoes a swap together with the foods it skipped', async () => {
    const { service, logRepository } = setup({
      rest: [{ id: 'milk', foodId: 'milk' }],
    });
    await service.replace('u1', 'item', { foodId: 'paratha', skipRest: true });
    const calls = logRepository.upsertTodayStatus.mock.calls as Array<
      [{ mealPlanItemId: string; notes?: string }]
    >;
    const skipped = calls.find(([log]) => log.mealPlanItemId === 'milk');

    await service.undo('u1', 'item');
    expect(logRepository.deleteTodayForItem).toHaveBeenCalledWith(
      'u1',
      'item',
      skipped?.[0].notes,
      expect.any(Date),
      expect.any(Date),
    );
    expect(skipped?.[0].notes).toContain('item');
  });

  it('counts what was eaten, not what was planned', async () => {
    const { service } = setup({
      logs: [
        {
          id: 'log',
          mealPlanItemId: 'item',
          status: 'replaced',
          consumedQuantity: 3,
          actualCalories: 750,
          actualProtein: 24,
          replacementFood: paratha,
        },
      ],
    });
    const { meals } = await service.getToday('u1');
    expect(meals[0].eaten).toMatchObject({
      foodName: 'Sattu Paratha',
      amountLabel: '3 pieces',
      imageUrl: 'https://cdn/paratha.webp',
    });
    expect(await service.getNutritionSummary('u1')).toMatchObject({
      calories: 750,
      protein: 24,
      carbs: 108,
      fats: 24,
    });
  });

  it('logs an extra for today and leaves the weekly plan alone', async () => {
    const { service, logRepository, itemRepository, rebuildForDate } = setup();
    await service.logEaten('u1', {
      foodId: 'paratha',
      mealType: 'snack',
      quantity: 2,
    });
    expect(itemRepository.create).not.toHaveBeenCalled();
    expect(logRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ mealType: 'snack', actualCalories: 500 }),
    );
    expect(rebuildForDate).toHaveBeenCalled();
  });

  it('lists extras and adds them to the totals', async () => {
    const { service } = setup({
      extras: [
        {
          id: 'extra',
          mealType: 'snack',
          status: 'completed',
          consumedQuantity: 2,
          actualCalories: 500,
          actualProtein: 16,
          originalFood: paratha,
        },
      ],
    });
    const { meals } = await service.getToday('u1');
    expect(meals[1]).toMatchObject({
      id: 'extra',
      isExtra: true,
      foodName: 'Sattu Paratha',
      calories: 500,
    });
    expect(await service.getNutritionSummary('u1')).toMatchObject({
      calories: 500,
      carbs: 72,
      mealsTotal: 2,
      mealsCompleted: 1,
    });
  });

  it('undoes an extra by removing it', async () => {
    const { service, logRepository } = setup();
    expect(await service.undo('u1', 'extra')).toMatchObject({
      status: 'removed',
    });
    expect(logRepository.deleteExtra).toHaveBeenCalledWith(
      'u1',
      'extra',
      expect.any(Date),
      expect.any(Date),
    );
  });

  it("refuses a food that is not in the user's list", async () => {
    const { service } = setup({ isInList: false });
    await expect(
      service.replace('u1', 'item', { foodId: 'someone-elses' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
