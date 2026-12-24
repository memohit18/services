import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AiDietResponseSchema,
  type AiDietResponse,
} from './diet-response.schema';
import { balancePlan, type FoodMacros } from './meal-balancer';

export type DietValidationContext = {
  engineCalories: number;
  engineProtein: number;
  restrictedFoods: string[];
  allowedFoodNames: string[];
  /** With macros supplied, each day's meals must add up to the targets. */
  foods?: FoodMacros[];
  days?: number;
  mealsPerDay?: number;
};

const CALORIE_TOLERANCE = 0.1;
const MIN_PROTEIN_SHARE = 0.9;

@Injectable()
export class DietResponseValidator {
  validate(raw: unknown, ctx: DietValidationContext): AiDietResponse {
    const parsed = AiDietResponseSchema.safeParse(raw);
    if (!parsed.success) {
      const details = parsed.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
        .join('; ');
      throw new BadRequestException(`Invalid AI diet response: ${details}`);
    }

    const data = parsed.data;
    // Claimed totals only matter when the real ones cannot be calculated.
    if (!ctx.foods) this.assertMacros(data, ctx);
    this.assertFoods(data, ctx);
    this.assertDays(data, ctx);
    return ctx.foods ? this.fitToTargets(data, ctx, ctx.foods) : data;
  }

  private assertDays(data: AiDietResponse, ctx: DietValidationContext) {
    for (let day = 1; day <= (ctx.days ?? 0); day++) {
      const slots = new Set(
        data.meals.filter((m) => m.dayNumber === day).map((m) => m.mealType),
      ).size;
      const expected = Math.min(4, ctx.mealsPerDay ?? 1);
      if (slots < expected) {
        throw new BadRequestException(
          `Day ${day} has ${slots} of ${expected} meals`,
        );
      }
    }
  }

  /** The model's claimed totals are not trusted; the foods themselves are. */
  private fitToTargets(
    data: AiDietResponse,
    ctx: DietValidationContext,
    foods: FoodMacros[],
  ): AiDietResponse {
    const target = {
      calories: ctx.engineCalories,
      protein: ctx.engineProtein,
    };
    const days = balancePlan(data.meals, foods, target);
    for (const { dayNumber, total } of days) {
      const gap = Math.abs(total.calories - target.calories) / target.calories;
      if (
        gap > CALORIE_TOLERANCE ||
        total.protein < target.protein * MIN_PROTEIN_SHARE
      ) {
        throw new BadRequestException(
          `Day ${dayNumber} meals add up to ${total.calories} kcal and ${total.protein} g protein; the target is ${target.calories} kcal and ${target.protein} g. Use more varied foods`,
        );
      }
    }
    return {
      ...data,
      dailyCalories: Math.round(target.calories),
      dailyProtein: target.protein,
      meals: days.flatMap((day) => day.meals),
    };
  }

  private assertMacros(data: AiDietResponse, ctx: DietValidationContext) {
    const calorieDrift =
      Math.abs(data.dailyCalories - ctx.engineCalories) / ctx.engineCalories;
    if (calorieDrift > 0.1) {
      throw new BadRequestException(
        `AI dailyCalories ${data.dailyCalories} is outside 10% of engine target ${ctx.engineCalories}`,
      );
    }

    const proteinDrift =
      Math.abs(data.dailyProtein - ctx.engineProtein) / ctx.engineProtein;
    if (proteinDrift > 0.1) {
      throw new BadRequestException(
        `AI dailyProtein ${data.dailyProtein} is outside 10% of engine target ${ctx.engineProtein}`,
      );
    }

    const macroKcal =
      data.dailyProtein * 4 + data.dailyCarbs * 4 + data.dailyFats * 9;
    const macroDrift = Math.abs(macroKcal - data.dailyCalories) / data.dailyCalories;
    if (macroDrift > 0.2) {
      throw new BadRequestException(
        `AI macros (${Math.round(macroKcal)} kcal) do not match dailyCalories ${data.dailyCalories}`,
      );
    }
  }

  private assertFoods(data: AiDietResponse, ctx: DietValidationContext) {
    if (data.meals.length === 0) {
      throw new BadRequestException('AI diet response is missing meals');
    }

    const restricted = new Set(
      ctx.restrictedFoods.map((name) => name.trim().toLowerCase()),
    );
    const allowed = new Set(
      ctx.allowedFoodNames.map((name) => name.trim().toLowerCase()),
    );

    for (const meal of data.meals) {
      const key = meal.foodName.trim().toLowerCase();
      if (restricted.has(key)) {
        throw new BadRequestException(
          `AI diet includes restricted food: ${meal.foodName}`,
        );
      }
      if (allowed.size > 0 && !allowed.has(key)) {
        throw new BadRequestException(
          `AI diet includes unknown food: ${meal.foodName}`,
        );
      }
    }
  }
}
