import { buildDietPrompt, type DietPromptContext } from './diet-prompt.builder';

describe('buildDietPrompt', () => {
  it('names allergies separately from restricted foods', () => {
    const prompt = buildDietPrompt({
      restrictedFoods: ['Oats'],
      favoriteFoods: [],
      availableFoods: [],
      catalogFoods: [],
      allergies: 'peanuts',
    } as unknown as DietPromptContext);
    expect(prompt).toContain('Restricted foods (NEVER use): Oats');
    expect(prompt).toContain(
      'Allergies (NEVER use any food containing these): peanuts',
    );
  });
});
