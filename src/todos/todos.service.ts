import { Injectable, NotFoundException } from '@nestjs/common';
import type { Todo } from '@prisma/client';
import { calendarDay } from '../fitforge/shared/utils/calendar-day';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateTodoDto } from './dto/create-todo.dto';
import type { UpdateTodoDto } from './dto/update-todo.dto';

const PRIORITY_ORDER: Record<string, number> = { high: 0, normal: 1, low: 2 };

@Injectable()
export class TodosService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const rows = await this.prisma.todo.findMany({ where: { userId } });
    return rows.map(toView).sort(byUrgency);
  }

  async create(userId: string, dto: CreateTodoDto) {
    const row = await this.prisma.todo.create({
      data: {
        ...toColumns(dto),
        title: dto.title,
        userId,
        completedAt: dto.status === 'done' ? new Date() : null,
      },
    });
    return toView(row);
  }

  async update(userId: string, id: string, dto: UpdateTodoDto) {
    const existing = await this.prisma.todo.findFirst({
      where: { id, userId },
    });
    if (!existing) throw new NotFoundException('Todo not found');

    const [row] = await this.prisma.todo.updateManyAndReturn({
      where: { id, userId },
      data: {
        ...toColumns(dto),
        ...(dto.status && {
          completedAt:
            dto.status === 'done' ? (existing.completedAt ?? new Date()) : null,
        }),
      },
    });
    // Deleted by another tab in the meantime.
    if (!row) throw new NotFoundException('Todo not found');
    return toView(row);
  }

  async remove(userId: string, id: string) {
    const { count } = await this.prisma.todo.deleteMany({
      where: { id, userId },
    });
    if (count === 0) throw new NotFoundException('Todo not found');
    return { id };
  }
}

function toColumns({ dueDate, ...rest }: UpdateTodoDto) {
  return {
    ...rest,
    ...(dueDate !== undefined && { dueDate: dueDate && new Date(dueDate) }),
  };
}

function toView(todo: Todo) {
  return {
    id: todo.id,
    title: todo.title,
    notes: todo.notes,
    status: todo.status,
    priority: todo.priority,
    // A day, not a moment: a time would move it to another day elsewhere.
    dueDate: todo.dueDate?.toISOString().slice(0, 10) ?? null,
    isOverdue:
      todo.status !== 'done' &&
      todo.dueDate !== null &&
      todo.dueDate < calendarDay(),
    completedAt: todo.completedAt,
    createdAt: todo.createdAt,
    updatedAt: todo.updatedAt,
  };
}

type TodoView = ReturnType<typeof toView>;

/** Open before done; overdue, then priority, then due date, then oldest. */
function byUrgency(a: TodoView, b: TodoView): number {
  const isDone = (todo: TodoView) => Number(todo.status === 'done');
  if (isDone(a) || isDone(b)) {
    return (
      isDone(a) - isDone(b) || Number(b.completedAt) - Number(a.completedAt)
    );
  }
  return (
    Number(b.isOverdue) - Number(a.isOverdue) ||
    PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
    (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
    Number(a.createdAt) - Number(b.createdAt)
  );
}
