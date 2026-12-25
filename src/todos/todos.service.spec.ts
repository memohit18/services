import { NotFoundException } from '@nestjs/common';
import { TodosService } from './todos.service';

const NOW = new Date('2026-12-25T10:00:00Z');
const day = (value: string) => new Date(`${value}T00:00:00Z`);

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 't1',
  userId: 'me',
  title: 'Pay rent',
  notes: null,
  status: 'todo',
  priority: 'normal',
  dueDate: null,
  completedAt: null,
  createdAt: day('2026-12-01'),
  updatedAt: day('2026-12-01'),
  ...overrides,
});

function setup(rows: ReturnType<typeof row>[] = []) {
  const todo = {
    findMany: jest.fn().mockResolvedValue(rows),
    findFirst: jest.fn().mockResolvedValue(rows[0] ?? null),
    create: jest.fn(({ data }: { data: object }) =>
      Promise.resolve(row(data as never)),
    ),
    updateManyAndReturn: jest.fn(({ data }: { data: object }) =>
      Promise.resolve(rows[0] ? [{ ...rows[0], ...data }] : []),
    ),
    deleteMany: jest.fn().mockResolvedValue({ count: rows.length }),
  };
  return { todo, service: new TodosService({ todo } as never) };
}

describe('TodosService', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  describe('list', () => {
    it("only asks for the user's own todos", async () => {
      const { todo, service } = setup();
      await service.list('me');
      expect(todo.findMany).toHaveBeenCalledWith({ where: { userId: 'me' } });
    });

    it('puts overdue first, then high priority, then the nearest due date', async () => {
      const { service } = setup([
        row({ id: 'done', status: 'done', completedAt: NOW, priority: 'high' }),
        row({ id: 'low', priority: 'low' }),
        row({ id: 'someday' }),
        row({ id: 'next week', dueDate: day('2027-01-01') }),
        row({ id: 'today', dueDate: day('2026-12-25') }),
        row({ id: 'high', priority: 'high' }),
        row({ id: 'overdue', priority: 'low', dueDate: day('2026-12-24') }),
      ]);
      const todos = await service.list('me');
      expect(todos.map((todo) => todo.id)).toEqual([
        'overdue',
        'high',
        'today',
        'next week',
        'someday',
        'low',
        'done',
      ]);
      expect(todos.filter((todo) => todo.isOverdue)).toHaveLength(1);
    });

    it('shows the most recently finished first, and never as overdue', async () => {
      const done = { status: 'done', dueDate: day('2026-12-01') };
      const { service } = setup([
        row({ id: 'older', ...done, completedAt: day('2026-12-02') }),
        row({ id: 'newer', ...done, completedAt: day('2026-12-20') }),
      ]);
      const todos = await service.list('me');
      expect(todos.map((todo) => todo.id)).toEqual(['newer', 'older']);
      expect(todos.some((todo) => todo.isOverdue)).toBe(false);
    });

    it('counts a day as India does: 24 Dec is overdue once it is 25 Dec there', async () => {
      const { service } = setup([row({ dueDate: day('2026-12-24') })]);
      jest.setSystemTime(new Date('2026-12-24T18:29:00Z'));
      expect((await service.list('me'))[0].isOverdue).toBe(false);
      jest.setSystemTime(new Date('2026-12-24T18:31:00Z'));
      expect((await service.list('me'))[0].isOverdue).toBe(true);
    });
  });

  describe('create', () => {
    it('saves the todo for the user and returns the due date as a day', async () => {
      const { todo, service } = setup();
      const created = await service.create('me', {
        title: 'Pay rent',
        dueDate: '2026-12-31',
      });
      expect(todo.create).toHaveBeenCalledWith({
        data: {
          userId: 'me',
          title: 'Pay rent',
          dueDate: day('2026-12-31'),
          completedAt: null,
        },
      });
      expect(created).toMatchObject({
        title: 'Pay rent',
        dueDate: '2026-12-31',
        status: 'todo',
      });
      expect(created).not.toHaveProperty('userId');
    });

    it('can add something already done', async () => {
      const { service } = setup();
      const created = await service.create('me', {
        title: 'A',
        status: 'done',
      });
      expect(created.completedAt).toEqual(NOW);
    });
  });

  describe('update', () => {
    it('sets completedAt when a todo is done', async () => {
      const { todo, service } = setup([row()]);
      const updated = await service.update('me', 't1', { status: 'done' });
      expect(updated.completedAt).toEqual(NOW);
      expect(todo.updateManyAndReturn).toHaveBeenCalledWith({
        where: { id: 't1', userId: 'me' },
        data: { status: 'done', completedAt: NOW },
      });
    });

    it('clears completedAt when a todo is reopened', async () => {
      const { service } = setup([row({ status: 'done', completedAt: NOW })]);
      const updated = await service.update('me', 't1', { status: 'todo' });
      expect(updated.completedAt).toBeNull();
    });

    it('keeps the first completedAt when it was already done', async () => {
      const completedAt = day('2026-12-02');
      const { service } = setup([row({ status: 'done', completedAt })]);
      const updated = await service.update('me', 't1', { status: 'done' });
      expect(updated.completedAt).toEqual(completedAt);
    });

    it('changes only what was sent, and null removes the due date', async () => {
      const { todo, service } = setup([row({ dueDate: day('2026-12-31') })]);
      await service.update('me', 't1', { dueDate: null });
      await service.update('me', 't1', { title: 'New' });
      expect(todo.updateManyAndReturn.mock.calls.map(([a]) => a.data)).toEqual([
        { dueDate: null },
        { title: 'New' },
      ]);
    });
  });

  it("answers 'not found' for a todo that is missing or someone else's", async () => {
    const { todo, service } = setup();
    await expect(
      service.update('me', 'theirs', { status: 'done' }),
    ).rejects.toThrow(NotFoundException);
    await expect(service.remove('me', 'theirs')).rejects.toThrow(
      NotFoundException,
    );
    expect(todo.findFirst).toHaveBeenCalledWith({
      where: { id: 'theirs', userId: 'me' },
    });
    expect(todo.deleteMany).toHaveBeenCalledWith({
      where: { id: 'theirs', userId: 'me' },
    });
  });

  it('deletes a todo', async () => {
    const { service } = setup([row()]);
    expect(await service.remove('me', 't1')).toEqual({ id: 't1' });
  });
});
