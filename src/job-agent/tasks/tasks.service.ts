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
import {
  AddBackgroundTaskCommentDto,
  ResolveBackgroundTaskDto,
} from './dto/task-activity.dto';
import {
  isBusinessAutoClose,
  mapTaskError,
  type TaskErrorMapping,
} from './task-error-map';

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
          activities: {
            orderBy: { createdAt: 'desc' },
            take: 8,
          },
        },
      }),
    ]);

    const enriched = [];
    for (const item of items) {
      enriched.push(await this.ensureBusinessAutoClosed(item));
    }

    return {
      items: enriched.map((item) => this.withErrorMap(item)),
      total,
      page,
      limit,
    };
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
        activities: {
          orderBy: { createdAt: 'asc' },
          take: 100,
        },
      },
    });
    if (!task) {
      throw new NotFoundException('Background task not found');
    }
    return this.withErrorMap(await this.ensureBusinessAutoClosed(task));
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
    /** Delay job until this time (pg-boss startAfter). */
    startAfter?: Date;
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
        scheduledFor: input.startAfter ?? null,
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
        ...(input.startAfter ? { startAfter: input.startAfter } : {}),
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
    const mapping = mapTaskError(input.error);
    const autoClose = isBusinessAutoClose(mapping);
    await this.prisma.$transaction([
      this.prisma.backgroundTask.update({
        where: { id: input.backgroundTaskId },
        data: {
          status: BACKGROUND_TASK_STATUS.failed,
          error: input.error,
          errorCode: mapping.code,
          resolutionStatus: autoClose ? 'resolved' : 'open',
          resolvedAt: autoClose ? completedAt : null,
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
    await this.appendEvent(input.executionId, 'error', input.error, {
      errorCode: mapping.code,
      reasonKind: mapping.reasonKind,
      autoClose,
    });
    await this.appendActivity({
      backgroundTaskId: input.backgroundTaskId,
      kind: 'mapped',
      errorCode: mapping.code,
      message: `${mapping.title}: ${mapping.why}`,
      data: {
        resolveHint: mapping.resolveHint,
        agentAction: mapping.agentAction ?? 'none',
        rawError: input.error,
        reasonKind: mapping.reasonKind,
      },
    });
    if (autoClose) {
      await this.appendBusinessAutoCloseActivity(
        input.backgroundTaskId,
        mapping,
        input.error,
      );
    }
  }

  async addComment(
    userId: string,
    id: string,
    dto: AddBackgroundTaskCommentDto,
  ) {
    const task = await this.requireOwned(userId, id);
    const mapping = mapTaskError(task.error);
    const activity = await this.appendActivity({
      backgroundTaskId: task.id,
      userId,
      kind: 'comment',
      errorCode: task.errorCode ?? mapping.code,
      message: dto.message.trim(),
    });
    return {
      task: this.withErrorMap(await this.reloadTask(task.id)),
      activity,
    };
  }

  async resolve(userId: string, id: string, dto: ResolveBackgroundTaskDto) {
    const task = await this.requireOwned(userId, id);
    if (task.status !== BACKGROUND_TASK_STATUS.failed) {
      throw new BadRequestException('Only failed tasks can be acknowledged/resolved');
    }
    if (
      task.resolutionStatus === 'resolved' &&
      dto.resolution === 'acknowledged'
    ) {
      throw new BadRequestException('Task already resolved');
    }

    const mapping = mapTaskError(task.error);
    const resolvedAt = new Date();
    const comment = dto.comment?.trim();

    await this.prisma.backgroundTask.update({
      where: { id: task.id },
      data: {
        resolutionStatus: dto.resolution,
        resolvedAt,
        errorCode: task.errorCode ?? mapping.code,
      },
    });

    if (comment) {
      await this.appendActivity({
        backgroundTaskId: task.id,
        userId,
        kind: 'comment',
        errorCode: task.errorCode ?? mapping.code,
        message: comment,
      });
    }

    await this.appendActivity({
      backgroundTaskId: task.id,
      userId,
      kind: dto.resolution,
      errorCode: task.errorCode ?? mapping.code,
      message:
        dto.resolution === 'resolved'
          ? 'Marked resolved'
          : 'Acknowledged failure',
      data: {
        mappingCode: mapping.code,
        mappingTitle: mapping.title,
      },
    });

    return this.withErrorMap(await this.reloadTask(task.id));
  }

  async listActivities(userId: string, id: string) {
    await this.requireOwned(userId, id);
    return this.prisma.backgroundTaskActivity.findMany({
      where: { backgroundTaskId: id },
      orderBy: { createdAt: 'asc' },
    });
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

  private async requireOwned(userId: string, id: string) {
    const task = await this.prisma.backgroundTask.findFirst({
      where: { id, userId },
    });
    if (!task) {
      throw new NotFoundException('Background task not found');
    }
    return task;
  }

  private async reloadTask(id: string) {
    return this.prisma.backgroundTask.findUniqueOrThrow({
      where: { id },
      include: {
        executions: {
          orderBy: { attempt: 'desc' },
          take: 3,
        },
        activities: {
          orderBy: { createdAt: 'asc' },
          take: 100,
        },
      },
    });
  }

  private async appendActivity(input: {
    backgroundTaskId: string;
    userId?: string | null;
    kind: string;
    errorCode?: string | null;
    message: string;
    data?: Record<string, unknown>;
  }) {
    return this.prisma.backgroundTaskActivity.create({
      data: {
        backgroundTaskId: input.backgroundTaskId,
        userId: input.userId ?? null,
        kind: input.kind,
        errorCode: input.errorCode ?? null,
        message: input.message,
        data: (input.data ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  private async ensureBusinessAutoClosed<
    T extends {
      id: string;
      status: string;
      error?: string | null;
      errorCode?: string | null;
      resolutionStatus?: string | null;
    },
  >(task: T) {
    if (task.status !== BACKGROUND_TASK_STATUS.failed) return task;
    if ((task.resolutionStatus ?? 'open') !== 'open') return task;

    const mapping = mapTaskError(task.error);
    if (!isBusinessAutoClose(mapping)) return task;

    const resolvedAt = new Date();
    await this.prisma.backgroundTask.update({
      where: { id: task.id },
      data: {
        errorCode: task.errorCode ?? mapping.code,
        resolutionStatus: 'resolved',
        resolvedAt,
      },
    });
    await this.appendBusinessAutoCloseActivity(
      task.id,
      mapping,
      task.error ?? '',
    );
    return {
      ...task,
      errorCode: task.errorCode ?? mapping.code,
      resolutionStatus: 'resolved',
      resolvedAt,
    };
  }

  private async appendBusinessAutoCloseActivity(
    backgroundTaskId: string,
    mapping: TaskErrorMapping,
    rawError: string,
  ) {
    await this.appendActivity({
      backgroundTaskId,
      kind: 'resolved',
      errorCode: mapping.code,
      message:
        'Auto-closed due to business reason — expected lifecycle/approval stop, not a worker defect. No debugging needed.',
      data: {
        reasonKind: 'business',
        autoClosed: true,
        title: mapping.title,
        why: mapping.why,
        resolveHint: mapping.resolveHint,
        rawError,
      },
    });
  }

  private withErrorMap<
    T extends {
      error?: string | null;
      errorCode?: string | null;
      resolutionStatus?: string | null;
    },
  >(task: T) {
    const mapping = mapTaskError(task.error);
    return {
      ...task,
      errorCode: task.errorCode ?? mapping.code,
      errorMap: mapping,
      autoClosedBusiness:
        mapping.reasonKind === 'business' &&
        mapping.autoClose &&
        (task.resolutionStatus === 'resolved' ||
          task.resolutionStatus === 'acknowledged'),
    };
  }
}
