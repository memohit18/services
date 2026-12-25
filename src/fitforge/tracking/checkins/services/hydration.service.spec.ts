import { NotFoundException } from '@nestjs/common';
import { HydrationService } from './hydration.service';

type Row = { id: string; userId: string; amountMl: number; loggedAt: Date };

describe('HydrationService.remove', () => {
  const build = (rows: Row[]) => {
    const rebuiltDays: string[] = [];
    const repository = {
      findById: (id: string, userId: string) =>
        Promise.resolve(
          rows.find((r) => r.id === id && r.userId === userId) ?? null,
        ),
      remove: (id: string, userId: string) => {
        const at = rows.findIndex((r) => r.id === id && r.userId === userId);
        if (at >= 0) rows.splice(at, 1);
        return Promise.resolve({ count: at >= 0 ? 1 : 0 });
      },
    };
    const aggregator = {
      rebuildForDate: (userId: string, day: Date) => {
        rebuiltDays.push(day.toISOString().slice(0, 10));
        return Promise.resolve({
          waterIntakeMl: rows
            .filter((r) => r.userId === userId)
            .reduce((sum, r) => sum + r.amountMl, 0),
        });
      },
    };
    const service = new HydrationService(
      ...([repository, aggregator] as unknown as ConstructorParameters<
        typeof HydrationService
      >),
    );
    return { service, rebuiltDays };
  };
  const row = (id: string, userId: string, amountMl: number): Row => ({
    id,
    userId,
    amountMl,
    loggedAt: new Date('2026-12-24T19:00:00Z'), // 12:30 am on the 25th in India
  });

  it('removes only that entry and recalculates the day it was logged on', async () => {
    const rows = [row('a', 'me', 250), row('b', 'me', 500)];
    const { service, rebuiltDays } = build(rows);
    const result = await service.remove('me', 'b');
    expect(rows.map((r) => r.id)).toEqual(['a']);
    expect(result.hydration.currentMl).toBe(250);
    expect(rebuiltDays).toEqual(['2026-12-25']);
  });

  it("does not touch another user's entry", async () => {
    const rows = [row('a', 'someone-else', 250)];
    const { service, rebuiltDays } = build(rows);
    await expect(service.remove('me', 'a')).rejects.toThrow(NotFoundException);
    expect(rows).toHaveLength(1);
    expect(rebuiltDays).toEqual([]);
  });

  it('reports an entry that is already gone instead of removing another', async () => {
    const rows = [row('a', 'me', 250), row('b', 'me', 500)];
    const { service } = build(rows);
    await service.remove('me', 'b');
    await expect(service.remove('me', 'b')).rejects.toThrow(NotFoundException);
    expect(rows.map((r) => r.id)).toEqual(['a']);
  });
});
