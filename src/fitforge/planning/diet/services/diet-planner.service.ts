import {
  calendarDay,
  dayBounds,
  planDayNumber,
} from '../../../shared/utils/calendar-day';
import { isBlockedFood } from '../../../shared/utils/allergies';
import { dietTypeWhere } from '../../../shared/utils/diet-type';
import { suggestProteinSide } from '../../../shared/utils/protein-side';
import { resolveMealStatus } from '../../../shared/utils/meal-status';
import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  DailyCheckin,
  DietPlan,
  FoodMaster,
  MealPlanItem,
  Prisma,
  UserFitnessProfile,
} from '@prisma/client';
import { MEAL_TYPES } from '../../../../../db-schema/postgres/constants/fitforge-values';
import { PrismaService } from '../../../../prisma/prisma.service';
import { HydrationService } from '../../../tracking/checkins/services/hydration.service';
import {
  GroceryService,
  resolveFoodImageUrl,
} from '../../grocery/services/grocery.service';
import { targetNote } from '../ai/target-gap';
import { MealPlansService } from '../../meal-plans/services/meal-plans.service';
import {
  foodMacros,
  type FoodMacros,
  formatFoodAmountLine,
  toMealAmountView,
} from '../../../shared/utils/food-amount.util';
import { DietService } from './diet.service';

const MEAL_SCHEDULE: Record<string, string> = {
  breakfast: '07:30',
  lunch: '13:00',
  snack: '16:00',
  dinner: '20:00',
};

const MEAL_DISPLAY_NAMES: Record<string, string> = {
  breakfast: 'BREAKFAST',
  lunch: 'LUNCH',
  snack: 'POST-WORKOUT',
  dinner: 'DINNER',
};

const GOAL_PHASE_LABELS: Record<string, string> = {
  muscle_gain: 'HYPERTROPHY FOCUS',
  fat_loss: 'FAT LOSS FOCUS',
  recomposition: 'RECOMPOSITION FOCUS',
  lean_bulk: 'LEAN BULK FOCUS',
  maintenance: 'MAINTENANCE',
};

const GOAL_STATUS_MESSAGES: Record<string, string> = {
  muscle_gain:
    'Current protocol prioritizes lean mass accumulation. AI is monitoring glycemic response and protein synthesis windows.',
  fat_loss:
    'Current protocol prioritizes sustainable fat loss while preserving muscle. AI is monitoring calorie deficit and adherence.',
  recomposition:
    'Current protocol balances fat loss and muscle gain. AI is monitoring body composition signals and recovery.',
  lean_bulk:
    'Current protocol adds a small calorie surplus to gain weight steadily. AI is monitoring intake and training consistency.',
  maintenance:
    'Current protocol maintains your physique. AI is monitoring consistency and macro balance.',
};

const HYDRATION_TARGET_ML = 4000;
const FIBER_TARGET_G = 30;

/** Categories used when looking for carb-side swaps (FoodMaster.category values). */
const SWAP_CARB_CATEGORIES = ['grain', 'vegetable', 'legume', 'staple', 'fruit'];

type MealItemWithFood = MealPlanItem & { food: FoodMaster };

@Injectable()
export class DietPlannerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dietService: DietService,
    private readonly mealPlansService: MealPlansService,
    private readonly hydrationService: HydrationService,
    private readonly groceryService: GroceryService,
  ) {}

  async getDashboard(userId: string, dateInput?: string) {
    const date = dateInput ? parseDateOnly(dateInput) : calendarDay();
    const { start, end } = dayBounds(date);

    const [
      dietPlan,
      mealPlan,
      profile,
      transformation,
      todayCheckin,
      hasWorkoutPlan,
      blockedPreferences,
    ] = await Promise.all([
      this.dietService.getActive(userId).catch(() => null),
      this.mealPlansService.getActive(userId).catch(() => null),
      this.prisma.userFitnessProfile.findUnique({ where: { userId } }),
      this.prisma.transformationTarget.findFirst({
        where: { userId, status: 'active' },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.dailyCheckin.findUnique({
        where: { userId_checkInDate: { userId, checkInDate: date } },
        select: {
          caloriesConsumed: true,
          proteinConsumed: true,
          waterIntakeMl: true,
        },
      }),
      this.prisma.workoutPlan
        .findFirst({
          where: { userId, status: 'active' },
          select: { id: true },
        })
        .then((plan) => plan != null),
      this.prisma.userFoodPreference.findMany({
        where: { userId, preferenceType: { in: ['allergy', 'restricted'] } },
        select: { food: { select: { id: true, name: true } } },
      }),
    ]);
    const blockedFoods = blockedPreferences.map(({ food }) => food);

    if (!dietPlan) {
      throw new NotFoundException('No active diet plan. Generate targets first.');
    }

    const dayNumber = mealPlan ? planDayNumber(mealPlan, date) : 1;
    const todayItems = mealPlan
      ? mealPlan.items.filter((item) => item.dayNumber === dayNumber)
      : [];

    const eatenToday = await this.prisma.mealLog.findMany({
      where: {
        userId,
        consumedAt: { gte: start, lt: end },
        OR: [
          { mealPlanItemId: { in: todayItems.map((item) => item.id) } },
          // Food eaten on top of the plan.
          { mealPlanItemId: null, mealType: { not: null } },
        ],
      },
      include: { replacementFood: true, originalFood: true },
    });
    const logsByItemId = new Map(
      eatenToday.flatMap((log) =>
        log.mealPlanItemId ? [[log.mealPlanItemId, log] as const] : [],
      ),
    );
    const meals = buildMealSlots(
      todayItems.map((item) =>
        withReplacement(item, logsByItemId.get(item.id)),
      ),
      logsByItemId,
      hasWorkoutPlan,
    );

    const consumedFromMeals = sumConsumedMacros(eatenToday, todayItems);
    const caloriesConsumed =
      todayCheckin?.caloriesConsumed ?? consumedFromMeals.calories;
    const proteinConsumed =
      todayCheckin?.proteinConsumed ?? Math.round(consumedFromMeals.protein);

    const caloriesTarget = dietPlan.caloriesTarget ?? 0;
    const proteinTarget = dietPlan.proteinTarget ?? 0;
    const targets = {
      calories: caloriesTarget,
      protein: proteinTarget,
      carbs: dietPlan.carbsTarget ?? 0,
      fats: dietPlan.fatsTarget ?? 0,
    };

    const [swapSuggestion, groceryList] = await Promise.all([
      this.buildSwapSuggestion(meals, profile, blockedFoods),
      this.groceryService.getForPlanner(userId, mealPlan?.id ?? null),
    ]);

    const coachInsight = buildCoachInsight({
      date,
      meals,
      proteinTarget,
      proteinConsumed,
      caloriesTarget,
      caloriesConsumed,
      proteinSide: suggestProteinSide(
        profile?.dietType,
        profile?.allergies,
        blockedFoods.map(({ name }) => name),
      ),
    });

    return {
      date: date.toISOString().slice(0, 10),
      plan: {
        dietPlanId: dietPlan.id,
        mealPlanId: mealPlan?.id ?? null,
        version: dietPlan.version,
        label: `Diet Planner V${dietPlan.version}`,
        phase: buildPhaseLabel(dietPlan, planGoal(dietPlan, profile)),
        statusMessage: buildStatusMessage(planGoal(dietPlan, profile)),
        goal: dietPlan.goal ?? profile?.fitnessGoal ?? null,
        targetNote: targetNote(mealPlan?.items ?? [], targets),
      },
      targets,
      progress: {
        calories: {
          consumed: caloriesConsumed,
          remaining: Math.max(0, caloriesTarget - caloriesConsumed),
          percent: percentOf(caloriesConsumed, caloriesTarget),
        },
        protein: {
          consumed: proteinConsumed,
          remaining: Math.max(0, proteinTarget - proteinConsumed),
          percent: percentOf(proteinConsumed, proteinTarget),
        },
        carbs: macroProgress(consumedFromMeals.carbs, targets.carbs),
        fats: macroProgress(consumedFromMeals.fats, targets.fats),
        mealsCompleted: meals.filter((m) => m.status === 'completed').length,
        mealsAssigned: meals.length,
        mealsSkipped: meals.filter((m) => m.status === 'skipped').length,
        dietCompliance: computeCompliance(meals),
      },
      meals,
      hydration: {
        currentMl: todayCheckin?.waterIntakeMl ?? 0,
        targetMl: HYDRATION_TARGET_ML,
        currentLiters: round1((todayCheckin?.waterIntakeMl ?? 0) / 1000),
        targetLiters: HYDRATION_TARGET_ML / 1000,
        percent: percentOf(todayCheckin?.waterIntakeMl ?? 0, HYDRATION_TARGET_ML),
        quickAddOptionsMl: [250, 500, 750, 1000],
      },
      vitals: buildVitals(consumedFromMeals, meals),
      coachInsight,
      swapSuggestion,
      groceryList,
      transformation: transformation
        ? {
            id: transformation.id,
            estimatedWeeks: transformation.estimatedWeeks,
            targetWeightKg: transformation.targetWeightKg,
            currentWeightKg: transformation.currentWeightKg,
          }
        : null,
      actions: {
        historyUrl: '/diet/history',
        editPlanUrl: `/diet/${dietPlan.id}`,
        checkinUrl: '/checkins',
        logMealUrl: '/meal-logs',
        groceryUrl: '/grocery/current',
        generateGroceryUrl: '/grocery/generate',
      },
    };
  }

  async addHydration(userId: string, amountMl: number) {
    const { checkin } = await this.hydrationService.log(userId, amountMl);
    return this.formatHydration(checkin);
  }

  private formatHydration(checkin: DailyCheckin) {
    const currentMl = checkin.waterIntakeMl ?? 0;
    return {
      currentMl,
      targetMl: HYDRATION_TARGET_ML,
      currentLiters: round1(currentMl / 1000),
      targetLiters: HYDRATION_TARGET_ML / 1000,
      percent: percentOf(currentMl, HYDRATION_TARGET_ML),
      quickAddOptionsMl: [250, 500, 750, 1000],
    };
  }

  private async buildSwapSuggestion(
    meals: ReturnType<typeof buildMealSlots>,
    profile: Pick<UserFitnessProfile, 'dietType' | 'allergies'> | null,
    blockedFoods: Pick<FoodMaster, 'id' | 'name'>[],
  ) {
    const pendingItem = meals
      .filter((m) => m.status === 'pending' || m.status === 'partial')
      .flatMap((m) => m.items.filter((i) => i.logStatus === 'pending'))
      .sort((a, b) => b.carbs - a.carbs)[0];

    if (!pendingItem) {
      return null;
    }

    // Checked after the query, as diet plans do: names must match by whole
    // word, so "Oats" also blocks "Oats Cooked". A limit on the query could
    // return only blocked foods and hide the safe ones.
    const search = async (
      where: Prisma.FoodMasterWhereInput,
      orderBy: Prisma.FoodMasterOrderByWithRelationInput[],
    ) => {
      const foods = await this.prisma.foodMaster.findMany({
        where: {
          id: { not: pendingItem.foodId },
          isVerified: true,
          ...dietTypeWhere(profile?.dietType),
          ...where,
        },
        orderBy,
      });
      return foods.filter(
        (food) => !isBlockedFood(food, profile?.allergies, blockedFoods),
      );
    };

    let alternatives = await search(
      {
        category: { in: SWAP_CARB_CATEGORIES },
        carbs: { lte: Math.max(pendingItem.carbs, 1) },
      },
      [{ protein: 'desc' }, { carbs: 'asc' }],
    );

    if (alternatives.length === 0) {
      alternatives = await search(
        {
          calories: {
            gte: Math.round(pendingItem.calories * 0.7),
            lte: Math.round(pendingItem.calories * 1.3),
          },
        },
        [{ protein: 'desc' }],
      );
    }

    if (alternatives.length === 0) {
      alternatives = await search(
        { category: { in: [...SWAP_CARB_CATEGORIES, 'protein', 'dairy'] } },
        [{ protein: 'desc' }],
      );
    }

    const suggestion =
      alternatives.find(
        (food) =>
          food.carbs <= pendingItem.carbs &&
          food.protein >= pendingItem.protein * 0.75,
      ) ??
      alternatives.find((food) => food.id !== pendingItem.foodId) ??
      null;

    if (!suggestion) {
      return null;
    }

    const carbDelta = round1(suggestion.carbs - pendingItem.carbs);
    const proteinDelta = round1(suggestion.protein - pendingItem.protein);

    const suggestedAmount = toMealAmountView(suggestion, 1);

    return {
      mealPlanItemId: pendingItem.id,
      mealType: pendingItem.mealType,
      current: {
        foodId: pendingItem.foodId,
        name: pendingItem.foodName,
        quantity: pendingItem.quantity,
        servingAmount: pendingItem.servingAmount,
        servingUnit: pendingItem.servingUnit,
        servingSize: pendingItem.servingSize,
        amount: pendingItem.amount,
        amountLabel: pendingItem.amountLabel,
        carbs: pendingItem.carbs,
        protein: pendingItem.protein,
        calories: pendingItem.calories,
        imageUrl: pendingItem.imageUrl,
        label: `${pendingItem.amountLabel} ${pendingItem.foodName} · ${Math.round(pendingItem.carbs)}g C`,
      },
      suggested: {
        foodId: suggestion.id,
        name: suggestion.name,
        quantity: 1,
        servingAmount: suggestedAmount.servingAmount,
        servingUnit: suggestedAmount.servingUnit,
        servingSize: suggestedAmount.servingSize,
        amount: suggestedAmount.amount,
        amountLabel: suggestedAmount.amountLabel,
        carbs: suggestion.carbs,
        protein: suggestion.protein,
        calories: suggestion.calories,
        imageUrl: resolveFoodImageUrl(suggestion),
        label: `${suggestedAmount.amountLabel} ${suggestion.name} · ${Math.round(suggestion.carbs)}g C`,
        reason:
          carbDelta < 0
            ? 'Lower glycemic load with solid protein'
            : proteinDelta > 0
              ? 'Higher protein at a similar calorie cost'
              : 'Closer macro fit for your remaining targets',
        deltas: {
          carbs: carbDelta,
          protein: proteinDelta,
          calories: suggestion.calories - pendingItem.calories,
        },
      },
    };
  }
}

function buildMealSlots(
  items: MealItemWithFood[],
  logsByItemId: Map<string, { status: string }>,
  hasWorkoutPlan: boolean,
) {
  return MEAL_TYPES.map((mealType) => {
    const slotItems = items.filter((item) => item.mealType === mealType);
    const itemStatuses = slotItems.map(
      (item) => logsByItemId.get(item.id)?.status ?? 'pending',
    );
    const status = resolveMealStatus(itemStatuses);
    // Skipped foods are not part of the meal, unless all of it was skipped.
    const isShown = (_: unknown, index: number) =>
      status === 'skipped' || itemStatuses[index] !== 'skipped';
    const macros = slotItems.filter(isShown).reduce(
      (acc, item) => ({
        calories: acc.calories + item.calories,
        protein: acc.protein + item.protein,
        carbs: acc.carbs + item.carbs,
        fats: acc.fats + item.fats,
      }),
      { calories: 0, protein: 0, carbs: 0, fats: 0 },
    );

    const mappedItems = slotItems.map((item) => {
      const amount = toMealAmountView(item.food, item.quantity);
      return {
        id: item.id,
        mealType,
        foodId: item.foodId,
        foodName: item.food.name,
        quantity: amount.quantity,
        servingAmount: amount.servingAmount,
        servingUnit: amount.servingUnit,
        servingSize: amount.servingSize,
        amount: amount.amount,
        amountLabel: amount.amountLabel,
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs,
        fats: item.fats,
        imageUrl: resolveFoodImageUrl(item.food),
        category: item.food.category ?? null,
        logStatus: logsByItemId.get(item.id)?.status ?? 'pending',
      };
    });

    const description =
      mappedItems.length > 0
        ? mappedItems
            .filter(isShown)
            .map((item) =>
              formatFoodAmountLine(item.foodName, {
                quantity: item.quantity,
                servingAmount: item.servingAmount,
                servingUnit: item.servingUnit,
                servingSize: item.servingSize,
                amount: item.amount,
                amountLabel: item.amountLabel,
              }),
            )
            .join(' · ')
        : 'No meal planned';

    return {
      mealType,
      displayName: MEAL_DISPLAY_NAMES[mealType] ?? mealType.toUpperCase(),
      scheduledTime: MEAL_SCHEDULE[mealType] ?? null,
      tag: resolveMealTag(mealType, macros, hasWorkoutPlan),
      description,
      imageUrl: mappedItems[0]?.imageUrl ?? null,
      macros: {
        calories: Math.round(macros.calories),
        protein: round1(macros.protein),
        carbs: round1(macros.carbs),
        fats: round1(macros.fats),
      },
      status,
      items: mappedItems,
      canSwap: status === 'pending' && mappedItems.length > 0,
      canEdit: mappedItems.length > 0,
    };
  }).filter((slot) => slot.items.length > 0 || slot.mealType === 'breakfast');
}

function resolveMealTag(
  mealType: string,
  macros: { calories: number; protein: number; carbs: number; fats: number },
  hasWorkoutPlan: boolean,
): string {
  // Post-workout snack is always the critical recovery window in the UI.
  if (mealType === 'snack') {
    return hasWorkoutPlan ? 'CRITICAL' : 'RECOVERY';
  }

  const proteinCals =
    macros.calories > 0 ? (macros.protein * 4) / macros.calories : 0;
  if (proteinCals >= 0.3 || macros.protein >= 35) {
    return 'HIGH PROTEIN';
  }
  if (macros.carbs >= 55) {
    return 'ENERGY';
  }
  if (mealType === 'breakfast') {
    return 'FOUNDATION';
  }
  if (macros.fats >= 25 && macros.protein < 25) {
    return 'SATIETY';
  }
  return 'BALANCED';
}

/** The planned item, showing the food that was eaten in its place. */
function withReplacement(
  item: MealItemWithFood,
  log?: { replacementFood: FoodMaster | null; consumedQuantity: number | null },
): MealItemWithFood {
  const food = log?.replacementFood;
  if (!food) return item;
  const quantity = log.consumedQuantity ?? 1;
  return {
    ...item,
    ...foodMacros(food, quantity),
    food,
    foodId: food.id,
    quantity,
  };
}

/** Nutrition of the logs that were eaten, in the portions that were eaten. */
function sumConsumedMacros(
  logs: {
    mealPlanItemId: string | null;
    status: string;
    consumedQuantity: number | null;
    replacementFood: FoodMaster | null;
    originalFood: FoodMaster | null;
  }[],
  items: MealItemWithFood[],
): FoodMacros {
  const itemById = new Map(items.map((item) => [item.id, item]));
  const total = { calories: 0, protein: 0, carbs: 0, fats: 0 };
  for (const log of logs) {
    if (!['completed', 'partial', 'replaced'].includes(log.status)) continue;
    const food =
      log.replacementFood ??
      (log.mealPlanItemId
        ? itemById.get(log.mealPlanItemId)
        : log.originalFood);
    if (!food) continue;
    const eaten = foodMacros(food, log.consumedQuantity ?? 1);
    total.calories += eaten.calories;
    total.protein += eaten.protein;
    total.carbs += eaten.carbs;
    total.fats += eaten.fats;
  }
  return total;
}

function macroProgress(grams: number, target: number) {
  const consumed = Math.round(grams);
  return {
    consumed,
    remaining: Math.max(0, target - consumed),
    percent: percentOf(consumed, target),
  };
}

function buildVitals(
  consumed: { carbs: number; protein: number; calories: number },
  meals: ReturnType<typeof buildMealSlots>,
) {
  const fiberEstimate = Math.round(consumed.carbs * 0.12);
  const fiberPercent = percentOf(fiberEstimate, FIBER_TARGET_G);
  const completedCount = meals.filter((m) => m.status === 'completed').length;

  return {
    fiber: {
      currentG: fiberEstimate,
      targetG: FIBER_TARGET_G,
      percent: fiberPercent,
      status: fiberPercent >= 80 ? 'good' : fiberPercent >= 50 ? 'moderate' : 'low',
      estimated: true,
    },
    sodium: {
      status: completedCount >= 2 ? 'moderate' : 'unknown',
      label: completedCount >= 3 ? 'High' : 'Normal',
      estimated: true,
    },
    caffeine: {
      currentMg: 0,
      status: 'low',
      estimated: true,
      note: 'Caffeine tracking not configured',
    },
  };
}

function buildCoachInsight(input: {
  date: Date;
  meals: ReturnType<typeof buildMealSlots>;
  proteinTarget: number;
  proteinConsumed: number;
  caloriesTarget: number;
  caloriesConsumed: number;
  proteinSide: string;
}) {
  const pending = input.meals.filter((m) => m.status === 'pending').length;
  const today = calendarDay();
  // The advice below is about what to eat next, so it only fits today.
  if (input.date.getTime() !== today.getTime()) {
    return {
      status: 'ON_TRACK',
      message: otherDayMessage(input.date < today, input.meals.length, pending),
      actionable: false,
      suggestedAction: null,
    };
  }

  const lunch = input.meals.find((m) => m.mealType === 'lunch');
  const proteinGap = input.proteinTarget - input.proteinConsumed;

  if (lunch && lunch.status === 'completed' && proteinGap > 10) {
    return {
      status: 'ACTIVE_ANALYSIS',
      message: `Your lunch is lacking ${Math.round(proteinGap)}g of high-quality protein to hit your daily target. Consider adding ${input.proteinSide} as a side.`,
      actionable: true,
      suggestedAction: 'APPLY_SUGGESTIONS',
    };
  }

  if (input.caloriesConsumed > input.caloriesTarget * 0.9 && proteinGap > 20) {
    return {
      status: 'ACTIVE_ANALYSIS',
      message: `You're close to your calorie target but still need ${Math.round(proteinGap)}g protein. Prioritize lean protein for remaining meals.`,
      actionable: true,
      suggestedAction: 'APPLY_SUGGESTIONS',
    };
  }

  if (pending > 0) {
    return {
      status: 'ACTIVE_ANALYSIS',
      message: `You have ${pending} meal${pending > 1 ? 's' : ''} remaining today. Stay on track to maintain your transformation momentum.`,
      actionable: false,
      suggestedAction: null,
    };
  }

  return {
    status: 'ON_TRACK',
    message:
      'Great work today — all planned meals are logged. Recovery and hydration are key for tomorrow.',
    actionable: false,
    suggestedAction: null,
  };
}

function otherDayMessage(isPast: boolean, planned: number, pending: number) {
  if (planned === 0) return 'No meals are planned for this day.';
  if (!isPast) {
    return `${planned} meal${planned > 1 ? 's are' : ' is'} planned for this day.`;
  }
  if (pending === 0) return 'All planned meals were logged on this day.';
  return `${pending} meal${pending > 1 ? "s weren't" : " wasn't"} logged on this day.`;
}

/** Older plans stored the AI's wording ("Fat Loss"), so normalise before lookup. */
function planGoal(
  dietPlan: DietPlan,
  profile?: { fitnessGoal: string } | null,
) {
  const key = dietPlan.goal?.trim().toLowerCase().replace(/\s+/g, '_');
  return key && key in GOAL_PHASE_LABELS ? key : profile?.fitnessGoal;
}

function buildPhaseLabel(dietPlan: DietPlan, fitnessGoal?: string | null) {
  const focus = GOAL_PHASE_LABELS[fitnessGoal ?? ''] ?? 'TRANSFORMATION';
  return `PHASE ${dietPlan.version}: ${focus}`;
}

function buildStatusMessage(fitnessGoal?: string | null) {
  return GOAL_STATUS_MESSAGES[fitnessGoal ?? ''] ?? GOAL_STATUS_MESSAGES.maintenance;
}

function computeCompliance(meals: ReturnType<typeof buildMealSlots>) {
  if (meals.length === 0) {
    return 0;
  }
  const completed = meals.filter((m) => m.status === 'completed').length;
  return Math.round((completed / meals.length) * 100);
}

function parseDateOnly(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function percentOf(current: number, target: number) {
  if (target <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((current / target) * 100));
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}
