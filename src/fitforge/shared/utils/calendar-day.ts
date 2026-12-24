/**
 * Every user is in India, which has no daylight saving, so the day changes at
 * midnight there whatever timezone the server runs in.
 */
const APP_UTC_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The calendar day a moment falls on, as UTC midnight of that date. This is how
 * `checkInDate` is stored. A calendar day passed back in is returned unchanged.
 */
export function calendarDay(moment: Date | string = new Date()): Date {
  const local = new Date(new Date(moment).getTime() + APP_UTC_OFFSET_MS);
  return new Date(Math.floor(local.getTime() / DAY_MS) * DAY_MS);
}

/** The exact moments a calendar day starts and ends; use these for timestamps. */
export function dayBounds(day: Date = calendarDay()): {
  start: Date;
  end: Date;
} {
  const start = new Date(calendarDay(day).getTime() - APP_UTC_OFFSET_MS);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

/** Monday 1 to Sunday 7. */
export function weekdayNumber(day: Date = calendarDay()): number {
  return calendarDay(day).getUTCDay() || 7;
}

/** Which day of a repeating plan falls on `day`; day 1 is the start date. */
export function planDayNumber(
  plan: { startDate: Date | string | null; items: { dayNumber: number }[] },
  day: Date,
): number {
  if (!plan.startDate) return weekdayNumber(day);
  const length = Math.max(7, ...plan.items.map((item) => item.dayNumber));
  const elapsed = Math.round(
    (calendarDay(day).getTime() - calendarDay(plan.startDate).getTime()) /
      DAY_MS,
  );
  return (((elapsed % length) + length) % length) + 1;
}
