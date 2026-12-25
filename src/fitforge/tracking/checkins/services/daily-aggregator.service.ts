import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../prisma/prisma.service';
import { aggregateDailyCheckin } from '../aggregator/daily-aggregator.engine';
import { calendarDay, dayBounds } from '../../../shared/utils/calendar-day';
import { findPlannedMeals } from '../repositories/planned-meals';
import { DailyCheckinRepository } from '../repositories/daily-checkin.repository';
import { HydrationLogRepository } from '../repositories/hydration-log.repository';
import { WorkoutSessionLogRepository } from '../repositories/workout-session-log.repository';

@Injectable()
export class DailyAggregatorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dailyCheckinRepository: DailyCheckinRepository,
    private readonly hydrationLogRepository: HydrationLogRepository,
    private readonly workoutSessionLogRepository: WorkoutSessionLogRepository,
  ) {}

  /**
   * Rebuild DailyCheckin for a calendar day from meal / hydration /
   * workout-session / progress raw events.
   */
  async rebuildForDate(userId: string, day: Date = calendarDay()) {
    const checkInDate = calendarDay(day);
    const { start, end } = dayBounds(checkInDate);

    const [
      mealLogs,
      hydrationLogs,
      workoutSessions,
      progressLogs,
      dietPlan,
      workoutPlan,
      existing,
      plannedMeals,
    ] = await Promise.all([
      this.prisma.mealLog.findMany({
        where: {
          userId,
          OR: [
            { consumedAt: { gte: start, lt: end } },
            {
              consumedAt: null,
              createdAt: { gte: start, lt: end },
            },
          ],
        },
        select: {
          id: true,
          mealType: true,
          status: true,
          actualCalories: true,
          actualProtein: true,
          mealPlanItemId: true,
          mealPlanItem: { select: { mealType: true } },
        },
      }),
      this.hydrationLogRepository.findForDay(userId, start, end),
      this.workoutSessionLogRepository.findForDay(userId, start, end),
      this.prisma.progressLog.findMany({
        where: {
          userId,
          createdAt: { gte: start, lt: end },
        },
        orderBy: { createdAt: 'desc' },
        select: { weightKg: true, notes: true },
      }),
      this.prisma.dietPlan.findFirst({
        where: { userId, status: 'active' },
        select: { id: true },
      }),
      this.prisma.workoutPlan.findFirst({
        where: { userId, status: 'active' },
        select: { id: true },
      }),
      this.dailyCheckinRepository.findByUserAndDate(userId, checkInDate),
      findPlannedMeals(this.prisma, userId, checkInDate),
    ]);

    // Food eaten on top of the plan joins its meal, so that logging a banana
    // at breakfast does not complete the breakfast that is still pending.
    const extras = mealLogs.flatMap(({ id, mealType, mealPlanItemId }) =>
      mealType && !mealPlanItemId ? [{ id, mealType }] : [],
    );
    const extraIds = new Set(extras.map(({ id }) => id));

    const aggregated = aggregateDailyCheckin({
      mealLogs: mealLogs.map(({ id, mealPlanItem, mealType, ...log }) => ({
        ...log,
        mealPlanItemId: extraIds.has(id) ? id : log.mealPlanItemId,
        mealType: mealPlanItem?.mealType ?? mealType ?? 'other',
      })),
      plannedMeals: [...plannedMeals, ...extras],
      hydrationLogs,
      workoutSessions,
      progressLogs,
      dietPlanId: dietPlan?.id ?? null,
      workoutPlanId: workoutPlan?.id ?? null,
      existingNotes: existing?.notes ?? null,
    });

    return this.dailyCheckinRepository.upsert(userId, checkInDate, {
      dietPlanId: aggregated.dietPlanId,
      workoutPlanId: aggregated.workoutPlanId,
      weightKg: aggregated.weightKg,
      caloriesConsumed: aggregated.caloriesConsumed,
      proteinConsumed: aggregated.proteinConsumed,
      waterIntakeMl: aggregated.waterIntakeMl,
      mealsCompleted: aggregated.mealsCompleted,
      mealsSkipped: aggregated.mealsSkipped,
      dietCompliance: aggregated.dietCompliance,
      workoutCompleted: aggregated.workoutCompleted,
      notes: aggregated.notes,
      aggregatedAt: new Date(),
    });
  }
}
