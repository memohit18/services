import { NotFoundException } from '@nestjs/common';
import { WorkoutExecutionEngineService } from './workout-execution-engine.service';

type Log = {
  id: string;
  userId: string;
  workoutPlanExerciseId: string;
  workoutSessionId: string;
  setNumber: number | null;
  completedReps: string | null;
  completedWeight: number | null;
  completedSets: number | null;
  status: string;
};

describe('WorkoutExecutionEngineService.updateSet', () => {
  const log = (over: Partial<Log>): Log => ({
    id: 's1',
    userId: 'me',
    workoutPlanExerciseId: 'squat',
    workoutSessionId: 'session',
    setNumber: 1,
    completedReps: '10',
    completedWeight: 40,
    completedSets: 1,
    status: 'completed',
    ...over,
  });
  const build = (rows: Log[]) => {
    const repository = {
      findById: (id: string, userId: string) =>
        Promise.resolve(
          rows.find((r) => r.id === id && r.userId === userId) ?? null,
        ),
      update: (id: string, data: Partial<Log>) =>
        Promise.resolve(Object.assign(rows.find((r) => r.id === id)!, data)),
      findSetsForExercise: () =>
        Promise.resolve(rows.filter((r) => r.setNumber != null)),
      findExerciseCompletionLogs: () =>
        Promise.resolve(rows.filter((r) => r.setNumber == null)),
    };
    return new WorkoutExecutionEngineService(
      ...([{}, {}, repository, {}] as unknown as ConstructorParameters<
        typeof WorkoutExecutionEngineService
      >),
    );
  };

  it('changes only the set that was edited', async () => {
    const rows = [log({}), log({ id: 's2', setNumber: 2 })];
    await build(rows).updateSet('me', 'squat', 's2', {
      reps: '8',
      weight: 45,
    });
    expect(rows).toEqual([
      log({}),
      log({
        id: 's2',
        setNumber: 2,
        completedReps: '8',
        completedWeight: 45,
      }),
    ]);
  });

  it('updates the totals of an exercise already marked complete', async () => {
    const rows = [
      log({}),
      log({ id: 's2', setNumber: 2 }),
      log({
        id: 'summary',
        setNumber: null,
        completedReps: '10,10',
        completedSets: 2,
      }),
    ];
    await build(rows).updateSet('me', 'squat', 's2', {
      reps: '8',
      weight: 50,
    });
    expect(rows[2]).toMatchObject({
      completedReps: '10,8',
      completedWeight: 45,
      completedSets: 2,
    });
  });

  it("refuses another user's set", async () => {
    const rows = [log({ userId: 'someone-else' })];
    await expect(
      build(rows).updateSet('me', 'squat', 's1', { reps: '8' }),
    ).rejects.toThrow(NotFoundException);
    expect(rows[0].completedReps).toBe('10');
  });
});
