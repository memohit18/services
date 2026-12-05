import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ConnectorRegistry } from '../connectors/connector.registry';
import {
  discoverablePlatformKeys,
  getPlatformCapabilities,
  platformSupportsJobSync,
} from '../connectors/platform-capabilities';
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
  ) {}

  async listDefinitions() {
    const discoverable = discoverablePlatformKeys();
    const rows = await this.prisma.jobSourceDefinition.findMany({
      where: {
        isActive: true,
        key: { in: discoverable },
      },
      orderBy: { name: 'asc' },
    });

    return rows.map((row) => {
      const capabilities = getPlatformCapabilities(row.key);
      const hasConnector = Boolean(this.connectors.get(row.key));
      return {
        ...row,
        capabilities: [...capabilities],
        supportsSync: platformSupportsJobSync(row.key) && hasConnector,
        ingestChannels: {
          publicApi: capabilities.includes('public_api') && hasConnector,
          emailAlerts: capabilities.includes('email_alerts'),
          extension: capabilities.includes('extension_ingest'),
          supervisedBrowser: capabilities.includes('supervised_browser'),
        },
      };
    });
  }

  async listConnections(userId: string) {
    const connections = await this.prisma.userJobSourceConnection.findMany({
      where: {
        userId,
        // Apollo is people-intel only — never a job discovery source.
        sourceDefinition: { key: { notIn: ['manual', 'apollo'] } },
      },
      include: {
        sourceDefinition: true,
        syncRuns: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return connections.map((connection) => {
      const key = connection.sourceDefinition.key;
      const capabilities = getPlatformCapabilities(key);
      const hasConnector = Boolean(this.connectors.get(key));
      return {
        ...connection,
        latestSyncRun: connection.syncRuns[0] ?? null,
        syncRuns: undefined,
        capabilities: [...capabilities],
        supportsSync: platformSupportsJobSync(key) && hasConnector,
      };
    });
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
    const sourceKey = connection.sourceDefinition.key;
    if (
      sourceKey === 'apollo' ||
      sourceKey === 'manual' ||
      !platformSupportsJobSync(sourceKey) ||
      !this.connectors.get(sourceKey)
    ) {
      throw new ConflictException(
        'This connection does not support job discovery sync. Use Chrome extension import or Manual import instead.',
      );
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
