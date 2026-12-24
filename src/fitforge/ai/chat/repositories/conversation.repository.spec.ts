import { ConversationRepository } from './conversation.repository';

describe('ConversationRepository.getContextMessages', () => {
  it('returns the newest messages, oldest first', async () => {
    const all = Array.from({ length: 60 }, (_, i) => ({ id: i }));
    const findMany = jest.fn(
      ({ orderBy, take }: { orderBy: { createdAt: string }; take: number }) =>
        Promise.resolve(
          (orderBy.createdAt === 'desc' ? [...all].reverse() : all).slice(
            0,
            take,
          ),
        ),
    );
    const repository = new ConversationRepository({
      aiMessage: { findMany },
    } as never);

    const messages = await repository.getContextMessages('session', 50);

    expect(messages[0].id).toBe(10);
    expect(messages[49].id).toBe(59);
  });
});
