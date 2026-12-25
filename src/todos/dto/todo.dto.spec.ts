import { ValidationPipe, type Type } from '@nestjs/common';
import { CreateTodoDto } from './create-todo.dto';
import { UpdateTodoDto } from './update-todo.dto';

// The same settings as src/main.ts.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const check = (metatype: Type, body: object) =>
  pipe.transform(body, { type: 'body', metatype }) as Promise<object>;

describe('CreateTodoDto', () => {
  it('trims the title', async () => {
    expect(await check(CreateTodoDto, { title: '  Pay rent ' })).toEqual({
      title: 'Pay rent',
    });
  });

  it.each([
    ['no title', {}],
    ['an empty title', { title: '' }],
    ['a blank title', { title: '   ' }],
    ['a title over 200 characters', { title: 'a'.repeat(201) }],
    ['an unknown status', { title: 'A', status: 'later' }],
    ['an unknown priority', { title: 'A', priority: 'urgent' }],
    ['a date that does not exist', { title: 'A', dueDate: '2026-02-30' }],
    ['a due date with a time', { title: 'A', dueDate: '2026-12-25T10:00:00Z' }],
    ["someone else's userId", { title: 'A', userId: 'them' }],
  ])('rejects %s', async (_, body) => {
    await expect(check(CreateTodoDto, body)).rejects.toThrow();
  });
});

describe('UpdateTodoDto', () => {
  it.each([
    [{ status: 'done' }],
    [{ title: 'New', priority: 'high' }],
    [{ dueDate: null, notes: null }],
    [{ dueDate: '2026-12-31' }],
  ])('accepts %j', async (body) => {
    expect(await check(UpdateTodoDto, body)).toEqual(body);
  });

  it.each([
    [{ title: '' }],
    [{ title: null }],
    [{ status: null }],
    [{ priority: null }],
    [{ completedAt: '2026-12-25' }],
  ])('rejects %j', async (body) => {
    await expect(check(UpdateTodoDto, body)).rejects.toThrow();
  });
});
