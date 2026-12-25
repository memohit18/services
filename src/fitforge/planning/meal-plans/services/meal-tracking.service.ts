import { countMeals } from '../../../shared/utils/meal-status';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { FoodMaster, MealLog } from '@prisma/client';
import { MEAL_LOG_STATUSES } from '../../../../../db-schema/postgres/constants/fitforge-values';
import { PrismaService } from '../../../../prisma/prisma.service';
import {
  FitForgeCacheKeys,
  RedisService,
} from '../../../infrastructure/redis/redis.service';
import { DailyAggregatorService } from '../../../tracking/checkins/services/daily-aggregator.service';
import {
  calendarDay,
  dayBounds,
  planDayNumber,
} from '../../../shared/utils/calendar-day';
import {
  foodMacros,
  toMealAmountView,
} from '../../../shared/utils/food-amount.util';
import { ReplaceMealDto } from '../dto/replace-meal.dto';
import { MealItemRepository } from '../repositories/meal-item.repository';
import { MealLogRepository } from '../repositories/meal-log.repository';
import { MealPlanRepository } from '../repositories/meal-plan.repository';

@Injectable()
export class MealTrackingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mealPlanRepository: MealPlanRepository,
    private readonly mealItemRepository: MealItemRepository,
    private readonly mealLogRepository: MealLogRepository,
    private readonly redis: RedisService,
    private readonly dailyAggregator: DailyAggregatorService,
  ) {}

  async getToday(userId: string, dateInput?: string) {
    const date = dateInput
      ? calendarDay(`${dateInput}T00:00:00.000Z`)
      : calendarDay();
    const { start, end } = dayBounds(date);

    const plan = await this.mealPlanRepository.findActive(userId);
    if (!plan) {
      throw new NotFoundException('No active meal plan');
    }

    const dayNumber = planDayNumber(plan, date);
    const items = plan.items.filter((item) => item.dayNumber === dayNumber);
    const [logs, extras] = await Promise.all([
      this.mealLogRepository.findTodayForItems(
        userId,
        items.map((i) => i.id),
        start,
        end,
      ),
      this.mealLogRepository.findExtras(userId, start, end),
    ]);
    const logByItem = new Map<string, (typeof logs)[number]>();
    for (const log of logs) {
      if (log.mealPlanItemId && !logByItem.has(log.mealPlanItemId)) {
        logByItem.set(log.mealPlanItemId, log);
      }
    }

    return {
      date: date.toISOString().slice(0, 10),
      dayNumber,
      mealPlanId: plan.id,
      meals: [
        ...items.map((item) => {
          const log = logByItem.get(item.id);
          const logged =
            log?.status === 'completed' ||
            log?.status === 'replaced' ||
            log?.status === 'partial';
          const consumedQuantity = logged ? (log?.consumedQuantity ?? 1) : null;
          const scale = consumedQuantity ?? 1;
          const eaten =
            log?.status === 'replaced' && log.replacementFood
              ? eatenFood(log.replacementFood, scale)
              : null;
          const amount = toMealAmountView(item.food, item.quantity);
          const consumedAmount =
            consumedQuantity != null
              ? toMealAmountView(item.food, item.quantity * consumedQuantity)
              : null;
          return {
            id: item.id,
            mealType: item.mealType,
            foodId: item.foodId,
            foodName: item.food.name,
            quantity: item.quantity,
            servingAmount: amount.servingAmount,
            servingUnit: amount.servingUnit,
            servingSize: amount.servingSize,
            amount: amount.amount,
            amountLabel: amount.amountLabel,
            calories: item.calories,
            protein: item.protein,
            carbs: item.carbs,
            fats: item.fats,
            status: log?.status ?? 'pending',
            consumedQuantity,
            consumedAmount: consumedAmount?.amount ?? null,
            consumedAmountLabel: consumedAmount?.amountLabel ?? null,
            actualCalories: logged
              ? (log?.actualCalories ?? Math.round(item.calories * scale))
              : null,
            actualProtein: logged
              ? (log?.actualProtein ??
                Math.round(item.protein * scale * 10) / 10)
              : null,
            actualCarbs: logged
              ? (eaten?.carbs ?? round1(item.carbs * scale))
              : null,
            actualFats: logged
              ? (eaten?.fats ?? round1(item.fats * scale))
              : null,
            imageUrl: item.food.imageUrl,
            imageCredit: item.food.imageCredit,
            /** What was eaten instead of the planned food. */
            eaten,
            isExtra: false,
            logId: log?.id ?? null,
            replacementFoodId: log?.replacementFoodId ?? null,
            replacementFoodName: log?.replacementFood?.name ?? null,
            originalFoodName: log?.originalFood?.name ?? null,
          };
        }),
        ...extras.map((log) => toExtraMeal(log)),
      ],
    };
  }

  async getNutritionSummary(userId: string, dateInput?: string) {
    const today = await this.getToday(userId, dateInput);
    const plan = await this.mealPlanRepository.findActive(userId);
    if (!plan) {
      throw new NotFoundException('No active meal plan');
    }

    const targets = await this.prisma.dietPlan.findUnique({
      where: { id: plan.dietPlanId },
      select: {
        caloriesTarget: true,
        proteinTarget: true,
        carbsTarget: true,
        fatsTarget: true,
      },
    });

    let calories = 0;
    let protein = 0;
    let carbs = 0;
    let fats = 0;

    for (const meal of today.meals) {
      if (
        meal.status === 'completed' ||
        meal.status === 'replaced' ||
        meal.status === 'partial'
      ) {
        const scale = meal.consumedQuantity ?? 1;
        calories += meal.actualCalories ?? Math.round(meal.calories * scale);
        protein +=
          meal.actualProtein ?? Math.round(meal.protein * scale * 10) / 10;
        carbs += meal.actualCarbs ?? round1(meal.carbs * scale);
        fats += meal.actualFats ?? round1(meal.fats * scale);
      }
    }

    const mealCounts = countMeals(
      today.meals,
      today.meals.map((meal) => ({ ...meal, mealPlanItemId: meal.id })),
    );

    const calorieTarget = targets?.caloriesTarget ?? 0;
    const proteinTarget = targets?.proteinTarget ?? 0;

    return {
      date: today.date,
      dayNumber: today.dayNumber,
      calories,
      protein: Math.round(protein * 10) / 10,
      carbs: Math.round(carbs * 10) / 10,
      fats: Math.round(fats * 10) / 10,
      remainingCalories: Math.max(0, calorieTarget - calories),
      remainingProtein: Math.max(
        0,
        Math.round((proteinTarget - protein) * 10) / 10,
      ),
      calorieTarget,
      proteinTarget,
      carbsTarget: targets?.carbsTarget ?? null,
      fatsTarget: targets?.fatsTarget ?? null,
      mealCompletionPercent:
        mealCounts.assigned === 0
          ? 0
          : Math.round((mealCounts.completed / mealCounts.assigned) * 100),
      mealsTotal: mealCounts.assigned,
      mealsCompleted: mealCounts.completed,
    };
  }

  /** Logs food eaten on top of the plan. It counts for today only. */
  async logEaten(
    userId: string,
    opts: {
      foodId: string;
      mealType: string;
      quantity: number;
      notes?: string;
    },
  ) {
    const plan = await this.mealPlanRepository.findActive(userId);
    if (!plan) {
      throw new NotFoundException('No active meal plan');
    }

    const food = await this.findFood(userId, opts.foodId);
    const eaten = eatenFood(food, opts.quantity);
    const { dayStart } = this.todayBounds();
    const log = await this.mealLogRepository.create({
      user: { connect: { id: userId } },
      originalFood: { connect: { id: food.id } },
      mealType: opts.mealType,
      status: 'completed',
      consumedQuantity: opts.quantity,
      actualCalories: eaten.calories,
      actualProtein: eaten.protein,
      notes: opts.notes ?? null,
      consumedAt: new Date(),
    });
    await this.dailyAggregator.rebuildForDate(userId, dayStart);
    return log;
  }

  async complete(
    userId: string,
    mealItemId: string,
    opts?: { consumedQuantity?: number; notes?: string },
  ) {
    const qty = opts?.consumedQuantity ?? 1;
    return this.setStatus(userId, mealItemId, 'completed', {
      consumedQuantity: qty,
      notes: opts?.notes,
      scale: qty,
    });
  }

  async partial(
    userId: string,
    mealItemId: string,
    opts: { consumedQuantity: number; notes?: string },
  ) {
    if (opts.consumedQuantity <= 0 || opts.consumedQuantity >= 1) {
      throw new BadRequestException(
        'consumedQuantity for partial must be between 0 and 1 (exclusive of 0 and 1)',
      );
    }
    return this.setStatus(userId, mealItemId, 'partial', {
      consumedQuantity: opts.consumedQuantity,
      notes: opts.notes,
      scale: opts.consumedQuantity,
    });
  }

  async skip(userId: string, mealItemId: string, notes?: string) {
    return this.setStatus(userId, mealItemId, 'skipped', {
      consumedQuantity: 0,
      notes,
      scale: 0,
    });
  }

  async undo(userId: string, mealItemId: string) {
    const item = await this.mealItemRepository.findByIdForUser(
      mealItemId,
      userId,
    );
    const { dayStart, dayEnd } = this.todayBounds();
    if (!item) {
      const removed = await this.mealLogRepository.deleteExtra(
        userId,
        mealItemId,
        dayStart,
        dayEnd,
      );
      if (!removed) {
        throw new NotFoundException('Meal plan item not found');
      }
      await this.dailyAggregator.rebuildForDate(userId, dayStart);
      return { mealPlanItemId: null, status: 'removed' };
    }

    const existing = await this.mealLogRepository.findLatestForItemOnDay(
      userId,
      mealItemId,
      dayStart,
      dayEnd,
    );
    if (!existing) {
      throw new NotFoundException('No meal log to undo');
    }

    await this.mealLogRepository.deleteTodayForItem(
      userId,
      mealItemId,
      skippedForNote(mealItemId),
      dayStart,
      dayEnd,
    );
    await this.redis.del(FitForgeCacheKeys.activeMealPlan(userId));
    await this.dailyAggregator.rebuildForDate(userId, dayStart);

    return {
      mealPlanItemId: mealItemId,
      status: 'pending',
    };
  }

  async replace(userId: string, mealItemId: string, dto: ReplaceMealDto) {
    const item = await this.mealItemRepository.findByIdForUser(
      mealItemId,
      userId,
    );
    if (!item) {
      throw new NotFoundException('Meal plan item not found');
    }

    const replacement = await this.findFood(userId, dto.foodId);
    const quantity = dto.quantity ?? 1;
    const eaten = eatenFood(replacement, quantity);

    // Log-only for today — do not mutate MealPlanItem or the diet plan.
    const { dayStart, dayEnd } = this.todayBounds();
    const log = await this.mealLogRepository.upsertTodayStatus({
      userId,
      mealPlanItemId: mealItemId,
      status: 'replaced',
      originalFoodId: item.foodId,
      replacementFoodId: replacement.id,
      actualCalories: eaten.calories,
      actualProtein: eaten.protein,
      consumedQuantity: quantity,
      dayStart,
      dayEnd,
    });

    if (dto.skipRest) {
      await this.skipRestOfMeal(userId, item, dayStart, dayEnd);
    }

    await this.dailyAggregator.rebuildForDate(userId, dayStart);
    return log;
  }

  private async setStatus(
    userId: string,
    mealItemId: string,
    status: (typeof MEAL_LOG_STATUSES)[number],
    opts: {
      consumedQuantity?: number;
      notes?: string;
      scale: number;
    },
  ) {
    const item = await this.mealItemRepository.findByIdForUser(
      mealItemId,
      userId,
    );
    if (!item) {
      throw new NotFoundException('Meal plan item not found');
    }

    const { dayStart, dayEnd } = this.todayBounds();
    const scale = opts.scale;
    const log = await this.mealLogRepository.upsertTodayStatus({
      userId,
      mealPlanItemId: mealItemId,
      status,
      originalFoodId: item.foodId,
      actualCalories:
        status === 'skipped' ? 0 : Math.round(item.calories * scale),
      actualProtein:
        status === 'skipped' ? 0 : Math.round(item.protein * scale * 10) / 10,
      consumedQuantity: opts.consumedQuantity ?? null,
      notes: opts.notes ?? null,
      dayStart,
      dayEnd,
    });
    await this.dailyAggregator.rebuildForDate(userId, dayStart);
    return log;
  }

  /** The other foods of that meal, unless they are logged already. */
  private async skipRestOfMeal(
    userId: string,
    item: {
      id: string;
      mealPlanId: string;
      dayNumber: number;
      mealType: string;
    },
    dayStart: Date,
    dayEnd: Date,
  ) {
    const rest = await this.prisma.mealPlanItem.findMany({
      where: {
        id: { not: item.id },
        mealPlanId: item.mealPlanId,
        dayNumber: item.dayNumber,
        mealType: item.mealType,
        mealLogs: {
          none: { userId, consumedAt: { gte: dayStart, lt: dayEnd } },
        },
      },
      select: { id: true, foodId: true },
    });
    await Promise.all(
      rest.map((other) =>
        this.mealLogRepository.upsertTodayStatus({
          userId,
          mealPlanItemId: other.id,
          status: 'skipped',
          originalFoodId: other.foodId,
          actualCalories: 0,
          actualProtein: 0,
          consumedQuantity: 0,
          notes: skippedForNote(item.id),
          dayStart,
          dayEnd,
        }),
      ),
    );
  }

  private async findFood(userId: string, id: string) {
    const food = await this.prisma.foodMaster.findFirst({
      where: {
        id,
        OR: [{ isVerified: true }, { isCustom: true, createdByUserId: userId }],
      },
    });
    if (!food) {
      throw new NotFoundException('Food not found');
    }
    return food;
  }

  private todayBounds() {
    const { start: dayStart, end: dayEnd } = dayBounds();
    return { dayStart, dayEnd };
  }
}

/** Marks foods skipped by a swap, so that one undo brings them all back. */
function skippedForNote(mealItemId: string) {
  return `Skipped for replaced item ${mealItemId}`;
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

/** A food with its nutrition for the number of servings eaten. */
function eatenFood(food: FoodMaster, quantity: number) {
  return {
    foodId: food.id,
    foodName: food.name,
    imageUrl: food.imageUrl,
    imageCredit: food.imageCredit,
    servingSize: food.servingSize,
    quantity,
    amountLabel: toMealAmountView(food, quantity).amountLabel,
    ...foodMacros(food, quantity),
  };
}

/** Same shape as a planned meal that was eaten in full. */
function toExtraMeal(log: MealLog & { originalFood: FoodMaster | null }) {
  const quantity = log.consumedQuantity ?? 1;
  const food = log.originalFood;
  const eaten = food ? eatenFood(food, quantity) : null;
  const amount = food ? toMealAmountView(food, quantity) : null;
  // As logged: the food may have been edited or deleted since.
  const calories = log.actualCalories ?? eaten?.calories ?? 0;
  const protein = log.actualProtein ?? eaten?.protein ?? 0;
  const carbs = eaten?.carbs ?? 0;
  const fats = eaten?.fats ?? 0;
  return {
    id: log.id,
    mealType: log.mealType ?? 'snack',
    foodId: food?.id ?? null,
    foodName: food?.name ?? 'Deleted food',
    quantity,
    servingAmount: amount?.servingAmount ?? 1,
    servingUnit: amount?.servingUnit ?? 'serving',
    servingSize: food?.servingSize ?? null,
    amount: amount?.amount ?? quantity,
    amountLabel: amount?.amountLabel ?? null,
    calories,
    protein,
    carbs,
    fats,
    status: log.status,
    consumedQuantity: 1,
    consumedAmount: amount?.amount ?? quantity,
    consumedAmountLabel: amount?.amountLabel ?? null,
    actualCalories: calories,
    actualProtein: protein,
    actualCarbs: carbs,
    actualFats: fats,
    imageUrl: food?.imageUrl ?? null,
    imageCredit: food?.imageCredit ?? null,
    eaten: null,
    isExtra: true,
    logId: log.id,
    replacementFoodId: null,
    replacementFoodName: null,
    originalFoodName: food?.name ?? null,
  };
}
