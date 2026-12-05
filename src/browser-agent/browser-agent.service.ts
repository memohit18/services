import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  discoverablePlatformKeys,
  platformSupports,
} from '../job-agent/connectors/platform-capabilities';
import { PrismaService } from '../prisma/prisma.service';

const PROHIBITED_TASK_KINDS = new Set([
  'bypass_captcha',
  'scrape_background',
  'auto_message',
  'auto_apply',
]);

@Injectable()
export class BrowserAgentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private browserServiceConfigured() {
    return Boolean(this.config.get<string>('BROWSER_AGENT_URL')?.trim());
  }

  listSessions(userId: string) {
    return this.prisma.browserSession.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: {
        tasks: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
    });
  }

  async createSession(
    userId: string,
    input: { platformKey: string; label?: string },
  ) {
    if (!discoverablePlatformKeys().includes(input.platformKey)) {
      throw new BadRequestException(
        `Unknown or non-discoverable platform: ${input.platformKey}`,
      );
    }
    const supervisedEnabled = platformSupports(
      input.platformKey,
      'supervised_browser',
    );
    return this.prisma.browserSession.create({
      data: {
        userId,
        platformKey: input.platformKey,
        label: input.label?.trim() || null,
        status: 'created',
        capabilitiesJson: {
          supervised_browser: supervisedEnabled,
          messaging: false,
          apply: false,
          note: supervisedEnabled
            ? null
            : 'Session metadata only until ToS review enables supervised_browser',
        } as Prisma.InputJsonValue,
      },
    });
  }

  async enqueueTask(
    userId: string,
    sessionId: string,
    input: { kind: string; payloadJson?: Record<string, unknown> },
  ) {
    if (PROHIBITED_TASK_KINDS.has(input.kind)) {
      throw new BadRequestException(
        `Task kind ${input.kind} is prohibited (ToS / safety)`,
      );
    }

    const session = await this.prisma.browserSession.findFirst({
      where: { id: sessionId, userId },
    });
    if (!session) {
      throw new NotFoundException('Browser session not found');
    }

    if (!this.browserServiceConfigured()) {
      throw new ServiceUnavailableException(
        'Supervised browser service is not configured (set BROWSER_AGENT_URL). Nest API never embeds Chromium.',
      );
    }

    return this.prisma.browserTask.create({
      data: {
        sessionId,
        userId,
        kind: input.kind,
        status: 'awaiting_approval',
        requiresApproval: true,
        payloadJson: (input.payloadJson ?? {}) as Prisma.InputJsonValue,
      },
    });
  }

  async approveTask(userId: string, taskId: string) {
    const task = await this.prisma.browserTask.findFirst({
      where: { id: taskId, userId },
    });
    if (!task) {
      throw new NotFoundException('Browser task not found');
    }
    if (task.status !== 'awaiting_approval') {
      throw new BadRequestException(`Cannot approve task in status ${task.status}`);
    }
    if (!this.browserServiceConfigured()) {
      throw new ServiceUnavailableException(
        'Supervised browser service is not configured',
      );
    }
    // External Playwright worker would pick this up; we only flip status here.
    return this.prisma.browserTask.update({
      where: { id: task.id },
      data: {
        status: 'queued',
        approvedAt: new Date(),
      },
    });
  }
}
