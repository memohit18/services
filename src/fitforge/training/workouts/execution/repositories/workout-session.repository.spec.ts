import { WorkoutSessionRepository } from './workout-session.repository';

describe('WorkoutSessionRepository.findActive', () => {
  it('ignores sessions that already have an end time', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const repository = new WorkoutSessionRepository({
      workoutSessionLog: { findFirst },
    } as never);

    await repository.findActive('user');

    const [query] = findFirst.mock.calls[0] as [{ where: object }];
    expect(query.where).toMatchObject({ userId: 'user', completedAt: null });
  });
});
