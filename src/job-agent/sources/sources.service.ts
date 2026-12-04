import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApolloClient } from '../../company-intel/apollo.client';
import { PrismaService } from '../../prisma/prisma.service';
import { ConnectorRegistry } from '../connectors/connector.registry';
import { BACKGROUND_TASK_TYPES } from '../job-agent.constants';
import { BackgroundTasksService } from '../tasks/tasks.service';
import { CreateSourceConnectionDto } from './dto/create-source-connection.dto';
import { UpdateSourceConnectionDto } from './dto/update-source-connection.dto';

@Injectable()
export class SourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly backgroundTasks: BackgroundTasksService,
    private readonly connectors: ConnectorRegistry,
    @Inject(forwardRef(() => ApolloClient))
    private readonly apollo: ApolloClient,
  ) {}

  listDefinitions() {
    // Only connectors we actually implement (hide unused seed rows).
    const integratedKeys = this.connectors
      .listKeys()
      .filter((key) => key !== 'manual');
    return this.prisma.jobSourceDefinition.findMany({
      where: {
        isActive: true,
        key: { in: integratedKeys },
      },
      orderBy: { name: 'asc' },
    });
  }

  async listConnections(userId: string) {
    const connections = await this.prisma.userJobSourceConnection.findMany({
      where: { userId },
      include: {
        sourceDefinition: true,
        syncRuns: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return connections.map((connection) => ({
      ...connection,
      latestSyncRun: connection.syncRuns[0] ?? null,
      syncRuns: undefined,
    }));
  }

  async createConnection(userId: string, dto: CreateSourceConnectionDto) {
    const definition = await this.prisma.jobSourceDefinition.findFirst({
      where: { id: dto.sourceDefinitionId, isActive: true },
    });
    if (!definition) {
      throw new NotFoundException('Source definition not found');
    }

    try {
      return await this.prisma.userJobSourceConnection.create({
        data: {
          userId,
          sourceDefinitionId: dto.sourceDefinitionId,
          name: dto.name?.trim() || 'default',
          enabled: dto.enabled ?? true,
          configJson: (dto.configJson ?? undefined) as Prisma.InputJsonValue,
          healthStatus: 'unknown',
        },
        include: { sourceDefinition: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A connection with this source and name already exists',
        );
      }
      throw error;
    }
  }

  async updateConnection(
    userId: string,
    id: string,
    dto: UpdateSourceConnectionDto,
  ) {
    await this.requireConnection(userId, id);

    return this.prisma.userJobSourceConnection.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.enabled !== undefined && { enabled: dto.enabled }),
        ...(dto.configJson !== undefined && {
          configJson: dto.configJson as Prisma.InputJsonValue,
        }),
      },
      include: { sourceDefinition: true },
    });
  }

  async listSyncRuns(userId: string, connectionId?: string) {
    if (connectionId) {
      await this.requireConnection(userId, connectionId);
    }

    return this.prisma.jobSourceSyncRun.findMany({
      where: {
        connection: {
          userId,
          ...(connectionId ? { id: connectionId } : {}),
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        connection: {
          select: {
            id: true,
            name: true,
            healthStatus: true,
            sourceDefinition: { select: { key: true, name: true } },
          },
        },
      },
    });
  }

  /**
   * Ensure Apollo people-intel definition + per-user connection exist.
   * Never stores the raw API key — only configured/auth metadata.
   */
  async upsertApolloPeopleConnection(
    userId: string,
    health: { healthy: boolean; isLoggedIn: boolean },
  ) {
    const definition = await this.prisma.jobSourceDefinition.upsert({
      where: { key: 'apollo' },
      create: {
        key: 'apollo',
        name: 'Apollo people data',
        category: 'people_intel',
        description:
          'Company people coverage via Apollo (x-api-key header only)',
        isActive: true,
        requiresApiKey: true,
        requiresOAuth: false,
      },
      update: {
        isActive: true,
        name: 'Apollo people data',
        category: 'people_intel',
        requiresApiKey: true,
        description:
          'Company people coverage via Apollo (x-api-key header only)',
      },
    });

    const healthStatus =
      health.healthy && health.isLoggedIn
        ? 'healthy'
        : health.healthy
          ? 'degraded'
          : 'unhealthy';

    const configJson = {
      configured: true,
      authHeader: 'x-api-key',
    } as Prisma.InputJsonValue;

    const existing = await this.prisma.userJobSourceConnection.findFirst({
      where: {
        userId,
        sourceDefinitionId: definition.id,
        name: 'default',
      },
    });

    if (existing) {
      return this.prisma.userJobSourceConnection.update({
        where: { id: existing.id },
        data: {
          enabled: true,
          healthStatus,
          configJson,
          lastSuccessAt:
            healthStatus === 'healthy' ? new Date() : existing.lastSuccessAt,
          lastErrorAt: healthStatus === 'healthy' ? null : new Date(),
          lastError:
            healthStatus === 'healthy'
              ? null
              : 'Apollo auth/health did not confirm login',
        },
        include: { sourceDefinition: true },
      });
    }

    return this.prisma.userJobSourceConnection.create({
      data: {
        userId,
        sourceDefinitionId: definition.id,
        name: 'default',
        enabled: true,
        healthStatus,
        configJson,
        lastSuccessAt: healthStatus === 'healthy' ? new Date() : null,
        lastErrorAt: healthStatus === 'healthy' ? null : new Date(),
        lastError:
          healthStatus === 'healthy'
            ? null
            : 'Apollo auth/health did not confirm login',
      },
      include: { sourceDefinition: true },
    });
  }

  async enqueueSync(userId: string, connectionId: string) {
    const connection = await this.prisma.userJobSourceConnection.findFirst({
      where: { id: connectionId, userId },
      include: { sourceDefinition: true },
    });
    if (!connection) {
      throw new NotFoundException('Source connection not found');
    }
    if (!connection.enabled) {
      throw new ConflictException('Source connection is disabled');
    }

    // Apollo is people-intel only — never enqueue ja.discover.
    if (connection.sourceDefinition.key === 'apollo') {
      return this.refreshApolloHealth(userId, connection.id);
    }

    const syncRun = await this.prisma.jobSourceSyncRun.create({
      data: {
        connectionId: connection.id,
        status: 'queued',
      },
    });

    const task = await this.backgroundTasks.enqueueTask({
      userId,
      type: BACKGROUND_TASK_TYPES.discover,
      payload: {
        connectionId: connection.id,
        syncRunId: syncRun.id,
        sourceKey: connection.sourceDefinition.key,
      },
    });

    const updatedRun = await this.prisma.jobSourceSyncRun.update({
      where: { id: syncRun.id },
      data: { backgroundTaskId: task.id },
    });

    return {
      taskId: task.id,
      syncRunId: updatedRun.id,
      connectionId: connection.id,
      status: updatedRun.status,
    };
  }

  private async refreshApolloHealth(userId: string, connectionId: string) {
    if (!this.apollo.isConfigured()) {
      await this.prisma.userJobSourceConnection.update({
        where: { id: connectionId },
        data: {
          healthStatus: 'unhealthy',
          lastErrorAt: new Date(),
          lastError:
            'Apollo API key not configured for this process — use Manual import → Apollo',
        },
      });
      throw new ConflictException(
        'Apollo API key not configured for this process',
      );
    }

    try {
      const health = await this.apollo.healthCheck();
      const updated = await this.upsertApolloPeopleConnection(userId, health);
      return {
        taskId: null as string | null,
        syncRunId: null as string | null,
        connectionId: updated.id,
        status: 'succeeded' as const,
        healthOnly: true,
        healthy: health.healthy,
        isLoggedIn: health.isLoggedIn,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Apollo health check failed';
      await this.prisma.userJobSourceConnection.update({
        where: { id: connectionId },
        data: {
          healthStatus: 'unhealthy',
          lastErrorAt: new Date(),
          lastError: message.slice(0, 500),
        },
      });
      throw error;
    }
  }

  private async requireConnection(userId: string, id: string) {
    const connection = await this.prisma.userJobSourceConnection.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!connection) {
      throw new NotFoundException('Source connection not found');
    }
  }
}
