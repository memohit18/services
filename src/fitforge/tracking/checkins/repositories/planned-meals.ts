import type { PrismaService } from '../../../../prisma/prisma.service';
import { startOfLocalCalendarDay } from '../aggregator/daily-aggregator.engine';

/** Foods the active meal plan schedules for a day. */
export async function findPlannedMeals(
  prisma: PrismaService,
  userId: string,
  day: Date,
): Promise<{ id: string; mealType: string }[]> {
  const plan = await prisma.mealPlan.findFirst({
    where: { userId, status: 'active' },
    orderBy: { version: 'desc' },
    include: {
      items: { select: { id: true, dayNumber: true, mealType: true } },
    },
  });
  if (!plan || plan.items.length === 0) return [];

  const maxDay = plan.items.reduce(
    (max, item) => Math.max(max, item.dayNumber),
    7,
  );
  let dayNumber: number;
  if (plan.startDate) {
    const start = startOfLocalCalendarDay(plan.startDate);
    const diffDays = Math.floor((day.getTime() - start.getTime()) / 86_400_000);
    dayNumber = (((diffDays % maxDay) + maxDay) % maxDay) + 1;
  } else {
    const jsDay = day.getUTCDay();
    dayNumber = jsDay === 0 ? 7 : jsDay;
  }
  return plan.items.filter((item) => item.dayNumber === dayNumber);
}
