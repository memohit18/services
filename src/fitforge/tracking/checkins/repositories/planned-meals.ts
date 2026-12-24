import type { PrismaService } from '../../../../prisma/prisma.service';
import { planDayNumber } from '../../../shared/utils/calendar-day';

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

  const dayNumber = planDayNumber(plan, day);
  return plan.items.filter((item) => item.dayNumber === dayNumber);
}
