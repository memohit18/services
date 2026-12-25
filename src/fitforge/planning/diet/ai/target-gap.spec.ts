import { isCloseEnough, targetNote } from './target-gap';

const target = { calories: 2000, protein: 120, carbs: 250, fats: 60 };
const day = (dayNumber: number, macros: Partial<typeof target> = {}) => ({
  dayNumber,
  ...target,
  ...macros,
});

describe('isCloseEnough', () => {
  it.each([
    [{ protein: 72 }, true],
    [{ protein: 71 }, false],
    [{ calories: 2200 }, true],
    [{ calories: 2210 }, false],
    [{ carbs: 375, fats: 90 }, true],
    [{ carbs: 380 }, false],
    [{ fats: 29 }, false],
  ])('%j: %s', (macros, expected) => {
    expect(isCloseEnough({ ...target, ...macros }, target)).toBe(expected);
  });
});

describe('targetNote', () => {
  it('compares the daily average with the target', () => {
    const items = [day(1, { protein: 90 }), day(2, { protein: 100 })];
    expect(targetNote(items, target)).toBe(
      'This plan averages 95 g of protein a day. Your target is 120 g of protein.',
    );
  });

  it('names every target that is missed', () => {
    expect(targetNote([day(1, { protein: 80, carbs: 320 })], target)).toBe(
      'This plan averages 80 g of protein and 320 g of carbs a day. Your target is 120 g of protein and 250 g of carbs.',
    );
  });

  it('adds up the foods of a day', () => {
    const half = { calories: 1000, protein: 60, carbs: 125, fats: 30 };
    const items = [
      { dayNumber: 1, ...half },
      { dayNumber: 1, ...half },
    ];
    expect(targetNote(items, target)).toBeNull();
  });

  it('says nothing without meals or without targets', () => {
    expect(targetNote([], target)).toBeNull();
    const none = { calories: 0, protein: 0, carbs: 0, fats: 0 };
    expect(targetNote([day(1)], none)).toBeNull();
  });
});
