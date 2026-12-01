import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PgBossService } from '../../queue/pg-boss.service';
import type { JobAgentQueueName } from '../../queue/queue.constants';
import {
  BACKGROUND_TASK_STATUS,
  BACKGROUND_TASK_TYPES,
  QUEUE_BY_TASK_TYPE,
  TASK_EXECUTION_STATUS,
  type BackgroundTaskType,
} from '../job-agent.constants';
import type { JobAgentJobPayload } from '../types/job-payloads';
import { EnqueueMaintainDto } from './dto/enqueue-maintain.dto';
import { ListBackgroundTasksDto } from './dto/list-background-tasks.dto';

@Injectable()
export class BackgroundTasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pgBoss: PgBossService,
  ) {}

  async list(userId: string, query: ListBackgroundTasksDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.BackgroundTaskWhereInput = {
      userId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.backgroundTask.count({ where }),
      this.prisma.backgroundTask.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          executions: {
            orderBy: { attempt: 'desc' },
            take: 3,
          },
        },
      }),
    ]);

    return { items, total, page, limit };
  }

  async get(userId: string, id: string) {
    const task = await this.prisma.backgroundTask.findFirst({
      where: { id, userId },
      include: {
        executions: {
          orderBy: { attempt: 'desc' },
          include: {
            events: {
              orderBy: { createdAt: 'asc' },
              take: 50,
            },
          },
        },
      },
    });
    if (!task) {
      throw new NotFoundException('Background task not found');
    }
    return task;
  }

  async enqueueMaintain(userId: string, dto: EnqueueMaintainDto) {
    return this.enqueueTask({
      userId,
      type: BACKGROUND_TASK_TYPES.maintain,
      payload: { reason: dto.reason ?? 'manual' },
    });
  }

  async enqueueTask(input: {
    userId?: string | null;
    type: BackgroundTaskType;
    payload?: Record<string, unknown>;
    idempotencyKey?: string;
    priority?: number;
  }) {
    const queueName = QUEUE_BY_TASK_TYPE[input.type];
    if (!queueName) {
      throw new BadRequestException(`Unsupported task type: ${input.type}`);
    }

    if (input.idempotencyKey) {
      const existing = await this.prisma.backgroundTask.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) {
        return existing;
      }
    }

    const task = await this.prisma.backgroundTask.create({
      data: {
        userId: input.userId ?? null,
        type: input.type,
        queueName,
        status: BACKGROUND_TASK_STATUS.pending,
        priority: input.priority ?? 0,
        payload: (input.payload ?? {}) as Prisma.InputJsonValue,
        idempotencyKey: input.idempotencyKey,
      },
    });

    const jobPayload: JobAgentJobPayload = {
      backgroundTaskId: task.id,
      userId: input.userId ?? null,
      type: input.type,
      payload: input.payload ?? {},
    };

    try {
      const pgBossJobId = await this.pgBoss.send(queueName, jobPayload, {
        priority: input.priority ?? 0,
        retryLimit: 5,
        retryDelay: 30,
        retryBackoff: true,
        singletonKey: input.idempotencyKey,
      });

      return this.prisma.backgroundTask.update({
        where: { id: task.id },
        data: {
          status: BACKGROUND_TASK_STATUS.queued,
          pgBossJobId: pgBossJobId ?? null,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to enqueue task';
      return this.prisma.backgroundTask.update({
        where: { id: task.id },
        data: {
          status: BACKGROUND_TASK_STATUS.failed,
          error: message,
          completedAt: new Date(),
        },
      });
    }
  }

  async cancel(userId: string, id: string) {
    const task = await this.get(userId, id);

    if (
      task.status === BACKGROUND_TASK_STATUS.succeeded ||
      task.status === BACKGROUND_TASK_STATUS.failed ||
      task.status === BACKGROUND_TASK_STATUS.cancelled
    ) {
      throw new BadRequestException(`Task already ${task.status}`);
    }

    if (task.pgBossJobId) {
      try {
        await this.pgBoss.cancel(
          task.queueName as JobAgentQueueName,
          task.pgBossJobId,
        );
      } catch {
        // Domain cancel still proceeds if job already finished in pg-boss.
      }
    }

    return this.prisma.backgroundTask.update({
      where: { id: task.id },
      data: {
        status: BACKGROUND_TASK_STATUS.cancelled,
        completedAt: new Date(),
      },
    });
  }

  async markRunning(input: {
    backgroundTaskId: string;
    pgBossJobId: string;
    workerId: string;
    attempt: number;
  }) {
    const startedAt = new Date();

    const [task, execution] = await this.prisma.$transaction([
      this.prisma.backgroundTask.update({
        where: { id: input.backgroundTaskId },
        data: {
          status: BACKGROUND_TASK_STATUS.running,
          startedAt,
          pgBossJobId: input.pgBossJobId,
          error: null,
        },
      }),
      this.prisma.taskExecution.create({
        data: {
          backgroundTaskId: input.backgroundTaskId,
          attempt: input.attempt,
          status: TASK_EXECUTION_STATUS.running,
          pgBossJobId: input.pgBossJobId,
          workerId: input.workerId,
          startedAt,
        },
      }),
    ]);

    await this.appendEvent(execution.id, 'info', 'Task execution started');
    return { task, execution };
  }

  async markSucceeded(input: {
    backgroundTaskId: string;
    executionId: string;
    result?: Record<string, unknown>;
  }) {
    const completedAt = new Date();
    await this.prisma.$transaction([
      this.prisma.backgroundTask.update({
        where: { id: input.backgroundTaskId },
        data: {
          status: BACKGROUND_TASK_STATUS.succeeded,
          result: (input.result ?? {}) as Prisma.InputJsonValue,
          completedAt,
          error: null,
        },
      }),
      this.prisma.taskExecution.update({
        where: { id: input.executionId },
        data: {
          status: TASK_EXECUTION_STATUS.succeeded,
          result: (input.result ?? {}) as Prisma.InputJsonValue,
          completedAt,
        },
      }),
    ]);
    await this.appendEvent(input.executionId, 'info', 'Task execution succeeded');
  }

  async markFailed(input: {
    backgroundTaskId: string;
    executionId: string;
    error: string;
  }) {
    const completedAt = new Date();
    await this.prisma.$transaction([
      this.prisma.backgroundTask.update({
        where: { id: input.backgroundTaskId },
        data: {
          status: BACKGROUND_TASK_STATUS.failed,
          error: input.error,
          completedAt,
        },
      }),
      this.prisma.taskExecution.update({
        where: { id: input.executionId },
        data: {
          status: TASK_EXECUTION_STATUS.failed,
          error: input.error,
          completedAt,
        },
      }),
    ]);
    await this.appendEvent(input.executionId, 'error', input.error);
  }

  async appendEvent(
    taskExecutionId: string,
    level: 'info' | 'warn' | 'error',
    message: string,
    data?: Record<string, unknown>,
  ) {
    return this.prisma.taskExecutionEvent.create({
      data: {
        taskExecutionId,
        level,
        message,
        data: data as Prisma.InputJsonValue | undefined,
      },
    });
  }
}
