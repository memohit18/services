import { DietPlannerService } from './diet-planner.service';

type Where = { OR?: Array<{ dietType: { in: string[] } | null }> };

/** Returns the diet filter of every food search made when nothing matches. */
async function swapSearchesFor(dietType: string) {
  const findMany = jest.fn().mockResolvedValue([]);
  const service = new DietPlannerService(
    { foodMaster: { findMany } } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const meals = [
    {
      status: 'pending',
      items: [{ foodId: 'f1', logStatus: 'pending', carbs: 20, calories: 100 }],
    },
  ];
  await service['buildSwapSuggestion'](meals as never, dietType);
  const calls = findMany.mock.calls as Array<[{ where: Where }]>;
  return calls.map(([{ where }]) => where.OR);
}

describe('DietPlannerService swap suggestion', () => {
  it('keeps to the diet in every search, including the last resort', async () => {
    const vegan = [{ dietType: { in: ['vegan'] } }];
    expect(await swapSearchesFor('vegan')).toEqual([vegan, vegan, vegan]);
  });

  it('does not limit someone who eats everything', async () => {
    expect(await swapSearchesFor('non_vegetarian')).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});
