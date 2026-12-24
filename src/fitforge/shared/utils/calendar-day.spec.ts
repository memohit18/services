import {
  calendarDay,
  dayBounds,
  planDayNumber,
  weekdayNumber,
} from './calendar-day';

const iso = (date: Date) => date.toISOString();

describe('calendar day in India', () => {
  it('changes at midnight India time, not 5:30 am', () => {
    expect(iso(calendarDay(new Date('2026-12-24T18:29:59Z')))).toBe(
      '2026-12-24T00:00:00.000Z',
    );
    expect(iso(calendarDay(new Date('2026-12-24T18:30:00Z')))).toBe(
      '2026-12-25T00:00:00.000Z',
    );
    expect(iso(calendarDay('2026-12-31T20:00:00Z'))).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });

  it('leaves a calendar day unchanged', () => {
    const day = new Date('2026-12-25T00:00:00Z');
    expect(calendarDay(day)).toEqual(day);
  });

  it('covers exactly the moments that belong to the day', () => {
    const day = calendarDay(new Date('2026-12-24T19:00:00Z'));
    const { start, end } = dayBounds(day);
    expect(iso(start)).toBe('2026-12-24T18:30:00.000Z');
    expect(iso(end)).toBe('2026-12-25T18:30:00.000Z');
    expect(calendarDay(start)).toEqual(day);
    expect(calendarDay(new Date(end.getTime() - 1))).toEqual(day);
    expect(calendarDay(end)).not.toEqual(day);
  });

  it('numbers weekdays from Monday', () => {
    expect(weekdayNumber(new Date('2026-12-25T00:00:00Z'))).toBe(5);
    expect(weekdayNumber(new Date('2026-12-26T19:00:00Z'))).toBe(7);
  });

  it('starts a plan on the day it was made and repeats it', () => {
    const plan = {
      startDate: '2026-12-24T19:00:00Z',
      items: [{ dayNumber: 7 }],
    };
    const on = (date: string) => planDayNumber(plan, new Date(date));
    expect(on('2026-12-25T00:00:00Z')).toBe(1);
    expect(on('2026-12-31T00:00:00Z')).toBe(7);
    expect(on('2027-01-01T00:00:00Z')).toBe(1);
    expect(on('2026-12-24T00:00:00Z')).toBe(7);
  });
});
