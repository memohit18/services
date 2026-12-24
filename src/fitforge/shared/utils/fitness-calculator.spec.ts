import {
  calculateMacroTargets,
  calculateFitnessMetrics,
  resolveEffectiveGoal,
} from './fitness-calculator';

const goalFor = (fitnessGoal: string, targetWeightKg: number | null) =>
  resolveEffectiveGoal({ fitnessGoal, weightKg: 57, targetWeightKg });

describe('resolveEffectiveGoal', () => {
  it('follows the target weight when the goal says maintenance', () => {
    expect(goalFor('maintenance', 65)).toBe('lean_bulk');
    expect(goalFor('maintain_weight', 50)).toBe('fat_loss');
  });

  it('keeps maintenance at the target and leaves chosen goals alone', () => {
    expect(goalFor('maintenance', 57.5)).toBe('maintenance');
    expect(goalFor('maintenance', null)).toBe('maintenance');
    expect(goalFor('muscle_gain', 65)).toBe('muscle_gain');
  });
});

describe('calculateFitnessMetrics', () => {
  it('adds a calorie surplus when the target weight is higher', () => {
    const metrics = calculateFitnessMetrics({
      weightKg: 57,
      heightCm: 171,
      age: 30,
      gender: 'male',
      activityLevel: 'very_active',
      fitnessGoal: 'maintenance',
      targetWeightKg: 65,
    });
    expect(metrics.dailyCalorieTarget).toBe(metrics.tdee + 250);
    expect(metrics.proteinTarget).toBe(130);
  });
});

describe('calculateMacroTargets', () => {
  it('splits the calories so all macros add up to the target', () => {
    const { carbs, fats } = calculateMacroTargets(2819, 130);
    expect({ carbs, fats }).toEqual({ carbs: 377, fats: 88 });
    expect(Math.abs(130 * 4 + carbs * 4 + fats * 9 - 2819)).toBeLessThan(5);
  });
});
