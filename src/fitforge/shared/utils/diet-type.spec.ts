import { dietAllowsFood, dietTypeWhere } from './diet-type';

const LABELS = ['vegan', 'vegetarian', 'eggetarian', 'non_vegetarian', null];

describe('diet type rule', () => {
  it.each([
    ['vegan', ['vegan']],
    ['vegetarian', ['vegan', 'vegetarian', null]],
    ['eggetarian', ['vegan', 'vegetarian', 'eggetarian', null]],
    ['non_vegetarian', LABELS],
    [null, LABELS],
  ])('%s may eat %j', (dietType, expected) => {
    expect(LABELS.filter((label) => dietAllowsFood(dietType, label))).toEqual(
      expected,
    );
  });

  it.each(['vegan', 'vegetarian', 'eggetarian', 'non_vegetarian', null])(
    'selects the same foods in a query for %s',
    (dietType) => {
      const { OR } = dietTypeWhere(dietType);
      const selected = LABELS.filter(
        (label) =>
          !OR ||
          OR.some(({ dietType: wanted }) =>
            wanted === null ? label === null : wanted.in.includes(label ?? ''),
          ),
      );
      expect(selected).toEqual(
        LABELS.filter((label) => dietAllowsFood(dietType, label)),
      );
    },
  );
});
