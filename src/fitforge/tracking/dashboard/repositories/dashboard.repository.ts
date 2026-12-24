import { countMeals } from '../../../shared/utils/meal-status';
import { findPlannedMeals } from '../../checkins/repositories/planned-meals';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../prisma/prisma.service';
import { calendarDay, dayBounds } from '../../../shared/utils/calendar-day';

@Injectable()
export class DashboardRepository {
  constructor(private readonly prisma: PrismaService) {}

  findActiveTransformationTargets(userId: string) {
    return this.prisma.transformationTarget.findFirst({
      where: { userId, status: 'active' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        dailyCalorieTarget: true,
        proteinTarget: true,
      },
    });
  }

  findActiveDietTargets(userId: string) {
    return this.prisma.dietPlan.findFirst({
      where: { userId, status: 'active' },
      orderBy: { version: 'desc' },
      select: {
        id: true,
        caloriesTarget: true,
        proteinTarget: true,
      },
    });
  }

  async countAssignedMealsToday(userId: string, day = calendarDay()) {
    const planned = await findPlannedMeals(this.prisma, userId, day);
    return countMeals(planned, []).assigned;
  }

  findRecentCheckins(userId: string, days = 60) {
    const end = calendarDay();
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - (days - 1));
    return this.prisma.dailyCheckin.findMany({
      where: {
        userId,
        checkInDate: { gte: start, lte: end },
      },
      orderBy: { checkInDate: 'desc' },
    });
  }

  async findTodayRawCounts(userId: string, day = calendarDay()) {
    const { start, end } = dayBounds(day);
    const [mealLogs, hydrationLogs, workoutSessions, progressLogs] =
      await Promise.all([
        this.prisma.mealLog.count({
          where: {
            userId,
            OR: [
              { consumedAt: { gte: start, lt: end } },
              { consumedAt: null, createdAt: { gte: start, lt: end } },
            ],
          },
        }),
        this.prisma.hydrationLog.count({
          where: { userId, loggedAt: { gte: start, lt: end } },
        }),
        this.prisma.workoutSessionLog.count({
          where: {
            userId,
            OR: [
              { completedAt: { gte: start, lt: end } },
              { completedAt: null, createdAt: { gte: start, lt: end } },
            ],
          },
        }),
        this.prisma.progressLog.count({
          where: { userId, createdAt: { gte: start, lt: end } },
        }),
      ]);

    return { mealLogs, hydrationLogs, workoutSessions, progressLogs };
  }
}
