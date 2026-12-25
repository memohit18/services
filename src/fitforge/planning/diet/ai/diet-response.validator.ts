import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AiDietResponseSchema,
  type AiDietResponse,
} from './diet-response.schema';
import { nameMatchesRestriction } from '../../../shared/utils/allergies';
import { balancePlan, type FoodMacros } from './meal-balancer';
import { distance, isCloseEnough, missedTargets } from './target-gap';

export type DietValidationContext = {
  engineCalories: number;
  engineProtein: number;
  engineCarbs?: number;
  engineFats?: number;
  restrictedFoods: string[];
  allowedFoodNames: string[];
  /** With macros supplied, each day's meals must add up to the targets. */
  foods?: FoodMacros[];
  /** Set when the user has allergies; see balancePlan. */
  onlyPlannedFoods?: boolean;
  days?: number;
  mealsPerDay?: number;
};

export type ClosestPlan = {
  response: AiDietResponse;
  /** Distance from the targets, to compare plans. Lower is better. */
  distance: number;
};

/** The meals miss the targets. `closest` is set when they are still usable. */
export class TargetsMissedError extends BadRequestException {
  constructor(
    message: string,
    readonly closest: ClosestPlan | null,
  ) {
    super(message);
  }
}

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
      carbs: ctx.engineCarbs ?? data.dailyCarbs,
      fats: ctx.engineFats ?? data.dailyFats,
    };
    const days = balancePlan(data.meals, foods, target, {
      onlyPlannedFoods: ctx.onlyPlannedFoods,
    });
    const response: AiDietResponse = {
      ...data,
      dailyCalories: Math.round(target.calories),
      dailyProtein: target.protein,
      dailyCarbs: target.carbs,
      dailyFats: target.fats,
      meals: days.flatMap((day) => day.meals),
    };
    const missed = days.find(
      ({ total }) => missedTargets(total, target).length > 0,
    );
    if (missed) {
      const usable = days.every(({ total }) => isCloseEnough(total, target));
      throw new TargetsMissedError(
        `Day ${missed.dayNumber} meals add up to ${describe(missed.total)}; the target is ${describe(target)}. Use more varied foods`,
        usable
          ? {
              response,
              distance: days.reduce(
                (sum, { total }) => sum + distance(total, target),
                0,
              ),
            }
          : null,
      );
    }
    return response;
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
    const macroDrift =
      Math.abs(macroKcal - data.dailyCalories) / data.dailyCalories;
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

    const allowed = new Set(
      ctx.allowedFoodNames.map((name) => name.trim().toLowerCase()),
    );

    for (const meal of data.meals) {
      const key = meal.foodName.trim().toLowerCase();
      if (nameMatchesRestriction(meal.foodName, ctx.restrictedFoods)) {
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

function describe(macros: Omit<FoodMacros, 'name'>) {
  return `${macros.calories} kcal, ${macros.protein} g protein, ${macros.carbs} g carbs and ${macros.fats} g fat`;
}
