import { foodRule } from './food-rules';

export type DietPromptFood = {
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  servingAmount?: number;
  servingUnit?: string;
  servingSize?: string | null;
};

export type DietPromptContext = {
  fitnessGoal: string;
  dailyCalories: number;
  dailyProtein: number;
  dailyCarbs: number;
  dailyFats: number;
  dietType: string;
  activityLevel: string;
  workoutDaysPerWeek: number | null;
  estimatedWeeks: number | null;
  favoriteFoods: string[];
  restrictedFoods: string[];
  allergies: string | null;
  availableFoods: string[];
  budget: string;
  cuisine: string;
  mealsPerDay: number;
  cookingTimeMinutes: number | null;
  mealTiming: string | null;
  catalogFoods: DietPromptFood[];
  days: number;
};

export function buildDietPrompt(ctx: DietPromptContext): string {
  const catalog = ctx.catalogFoods
    .slice(0, 120)
    .map((f) => {
      const portion =
        f.servingAmount && f.servingUnit
          ? `${f.servingAmount} ${f.servingUnit}`
          : f.servingSize || '1 serving';
      return `- ${f.name} [portion ${portion}] (${f.calories} kcal, P${f.protein}/C${f.carbs}/F${f.fats}), max ${foodRule(f).perDay} per day`;
    })
    .join('\n');

  return `You are FitForge nutrition AI. Return JSON only. No markdown.

User context:
- Goal: ${ctx.fitnessGoal}
- Engine daily calories (target): ${ctx.dailyCalories}
- Engine daily protein (target g): ${ctx.dailyProtein}
- Engine daily carbs / fat (target g): ${ctx.dailyCarbs} / ${ctx.dailyFats}
- Diet type: ${ctx.dietType}
- Activity: ${ctx.activityLevel}
- Workout days/week: ${ctx.workoutDaysPerWeek ?? 'n/a'}
- Transformation timeline (weeks): ${ctx.estimatedWeeks ?? 'n/a'}
- Budget: ${ctx.budget}
- Cuisine: ${ctx.cuisine}
- Meals per day: ${ctx.mealsPerDay}
- Cooking time (minutes): ${ctx.cookingTimeMinutes ?? 'flexible'}
- Meal timing: ${ctx.mealTiming ?? 'flexible'}
- Favorite foods: ${ctx.favoriteFoods.join(', ') || 'none'}
- Restricted foods (NEVER use): ${ctx.restrictedFoods.join(', ') || 'none'}
- Allergies (NEVER use any food containing these): ${ctx.allergies?.trim() || 'none'}
- Available foods (prefer): ${ctx.availableFoods.join(', ') || 'any from catalog'}

Allowed food catalog (use ONLY these exact foodName values):
${catalog || '- (empty catalog)'}

Generate a ${ctx.days}-day Indian diet plan.

Return exactly this JSON shape:
{
  "goal": "Fat Loss",
  "dailyCalories": ${ctx.dailyCalories},
  "dailyProtein": ${ctx.dailyProtein},
  "dailyCarbs": ${ctx.dailyCarbs},
  "dailyFats": ${ctx.dailyFats},
  "meals": [
    {
      "dayNumber": 1,
      "mealType": "breakfast",
      "foodName": "<catalog food>",
      "quantity": 2
    },
    {
      "dayNumber": 1,
      "mealType": "breakfast",
      "foodName": "<another catalog food>",
      "quantity": 1
    }
  ]
}

Rules:
- dailyCalories must be within 10% of ${ctx.dailyCalories}.
- dailyProtein must be within 10% of ${ctx.dailyProtein}.
- meals must cover days 1..${ctx.days}.
- Each day must include mealType values appropriate for ${ctx.mealsPerDay} meals/day from: breakfast, lunch, snack, dinner.
- Build each meal from 2-4 foods that Indians really eat together, e.g. roti + dal + sabzi + curd, or poha + peanuts + milk.
- Lunch and dinner must each have a grain (rice or roti), a protein or dal, and a vegetable.
- Where the catalog allows, include a pulse and a fruit every day, and at most 3 fruits a day.
- Use one entry per food, repeating dayNumber and mealType.
- The foods of each day must really add up to about ${ctx.dailyCalories} kcal, at least ${ctx.dailyProtein} g protein, ${ctx.dailyCarbs} g carbs and ${ctx.dailyFats} g fat. Calculate this from the catalog values.
- Every day must have a different menu. Rotate breakfasts, pulses, vegetables, proteins and fruits across the week.
- In a week, use the same chicken, fish, paneer or dal on at most 4 days and the same breakfast dish on at most 2. Use curd, chaas, milk and each nut on at most 4 days, and peanut butter on at most 3.
- No meal may exceed a third of the day's calories. Breakfast has only one of roti, bread, poha, upma, idli, chilla or oats.
- No dal, chana, rajma, soya, chicken or fish at breakfast, and peanut butter only with bread or as a snack. Give at least 1 serving of sabzi.
- Prefer favorites and available foods.
- Never include restricted foods or foods containing the user's allergies.
- foodName MUST match the catalog exactly (case-insensitive match is ok).
- quantity is servings relative to the catalog portion shown in brackets (e.g. Milk portion 240 ml → quantity 1 means 240 ml; quantity 1.5 means 360 ml).
- Use quantities from 0.5 to 4 in steps of 0.5, but whole numbers for foods counted in pieces. Never exceed a food's max per day.`;
}
