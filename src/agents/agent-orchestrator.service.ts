import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LlmService } from '../common/ai/llm.service';
import { DiscoveryPulseService } from '../job-agent/discovery/discovery-pulse.service';
import { BACKGROUND_TASK_TYPES } from '../job-agent/job-agent.constants';
import { BackgroundTasksService } from '../job-agent/tasks/tasks.service';
import { PrismaService } from '../prisma/prisma.service';
import { AgentRegistry } from './agent.registry';
import {
  APPROVAL_STATUS,
  EXECUTION_STATUS,
  STEP_STATUS,
  type ExecutionPlan,
  type PlannedStep,
} from './agent.types';
import { CreateAgentExecutionDto } from './dto/create-agent-execution.dto';
import { DecideAgentApprovalDto } from './dto/decide-agent-approval.dto';

@Injectable()
export class AgentOrchestratorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AgentRegistry,
    private readonly llm: LlmService,
    private readonly backgroundTasks: BackgroundTasksService,
    private readonly discoveryPulse: DiscoveryPulseService,
  ) {}

  listDefinitions() {
    return this.registry.list();
  }

  listExecutions(userId: string) {
    return this.prisma.agentExecution.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: 40,
      include: {
        steps: { orderBy: { sortOrder: 'asc' } },
        approvals: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
    });
  }

  async getExecution(userId: string, id: string) {
    const execution = await this.prisma.agentExecution.findFirst({
      where: { id, userId },
      include: {
        steps: { orderBy: { sortOrder: 'asc' } },
        artifacts: { orderBy: { createdAt: 'asc' } },
        approvals: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!execution) {
      throw new NotFoundException('Agent execution not found');
    }
    return execution;
  }

  async createExecution(userId: string, dto: CreateAgentExecutionDto) {
    const selected = dto.agentKeys?.length
      ? dto.agentKeys
      : this.defaultAgentsForInstruction(dto.instruction);

    try {
      this.registry.assertKnown(selected);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid agent keys',
      );
    }

    const plan = await this.buildPlan(dto.instruction, selected);

    const execution = await this.prisma.agentExecution.create({
      data: {
        userId,
        instruction: dto.instruction.trim(),
        status: EXECUTION_STATUS.planned,
        selectedAgents: selected as Prisma.InputJsonValue,
        planJson: plan as unknown as Prisma.InputJsonValue,
        steps: {
          create: plan.steps.map((step, index) => ({
            stepKey: step.stepKey,
            agentKey: step.agentKey,
            title: step.title,
            status: step.dependsOn.length
              ? STEP_STATUS.blocked
              : STEP_STATUS.ready,
            dependsOn: step.dependsOn as Prisma.InputJsonValue,
            inputJson: (step.input ?? {}) as Prisma.InputJsonValue,
            sortOrder: index,
            requiresApproval: step.requiresApproval,
          })),
        },
        artifacts: {
          create: {
            kind: 'plan',
            title: 'Execution plan',
            contentText: plan.summary,
            contentJson: plan as unknown as Prisma.InputJsonValue,
          },
        },
      },
    });

    // Phase 10: every plan requires human approval before any future runtime.
    await this.prisma.agentApproval.create({
      data: {
        executionId: execution.id,
        status: APPROVAL_STATUS.pending,
        reason: 'Plan approval required before any side-effect steps run',
      },
    });
    await this.prisma.agentExecution.update({
      where: { id: execution.id },
      data: { status: EXECUTION_STATUS.awaitingApproval },
    });

    return this.getExecution(userId, execution.id);
  }

  async decideApproval(
    userId: string,
    approvalId: string,
    dto: DecideAgentApprovalDto,
  ) {
    const approval = await this.prisma.agentApproval.findFirst({
      where: { id: approvalId, execution: { userId } },
      include: { execution: true },
    });
    if (!approval) {
      throw new NotFoundException('Approval not found');
    }
    if (approval.status !== APPROVAL_STATUS.pending) {
      throw new BadRequestException('Approval already decided');
    }

    const updated = await this.prisma.agentApproval.update({
      where: { id: approvalId },
      data: {
        status: dto.decision,
        reason: dto.reason?.trim() || approval.reason,
        decidedAt: new Date(),
      },
    });

    if (dto.decision === 'rejected') {
      await this.prisma.agentExecution.update({
        where: { id: approval.executionId },
        data: {
          status: EXECUTION_STATUS.cancelled,
          completedAt: new Date(),
          error: dto.reason?.trim() || 'Plan rejected by user',
        },
      });
      await this.prisma.agentExecutionStep.updateMany({
        where: {
          executionId: approval.executionId,
          status: {
            in: [STEP_STATUS.pending, STEP_STATUS.ready, STEP_STATUS.blocked],
          },
        },
        data: { status: STEP_STATUS.cancelled },
      });
    } else {
      await this.prisma.agentExecution.update({
        where: { id: approval.executionId },
        data: {
          status: EXECUTION_STATUS.approved,
          approvedAt: new Date(),
          resultJson: {
            note: 'Plan approved. LangGraph runtime queued on ja.agent.',
          } as Prisma.InputJsonValue,
        },
      });
      await this.enqueueAgentRun(userId, approval.executionId, 'run');
    }

    return {
      approval: updated,
      execution: await this.getExecution(userId, approval.executionId),
    };
  }

  async runExecution(userId: string, id: string) {
    const execution = await this.requireOwned(userId, id);
    if (
      execution.status !== EXECUTION_STATUS.approved &&
      execution.status !== EXECUTION_STATUS.failed
    ) {
      throw new BadRequestException(
        `Cannot run execution in status ${execution.status}`,
      );
    }
    const task = await this.enqueueAgentRun(
      userId,
      id,
      execution.status === EXECUTION_STATUS.failed ? 'resume' : 'run',
    );
    return {
      taskId: task.id,
      execution: await this.getExecution(userId, id),
    };
  }

  async resumeExecution(userId: string, id: string) {
    const execution = await this.requireOwned(userId, id);
    if (execution.status !== EXECUTION_STATUS.failed) {
      throw new BadRequestException(
        `Can only resume failed executions (got ${execution.status})`,
      );
    }
    const task = await this.enqueueAgentRun(userId, id, 'resume');
    return {
      taskId: task.id,
      execution: await this.getExecution(userId, id),
    };
  }

  private enqueueAgentRun(
    userId: string,
    executionId: string,
    mode: 'run' | 'resume',
  ) {
    return this.backgroundTasks.enqueueTask({
      userId,
      type: BACKGROUND_TASK_TYPES.agent,
      payload: { executionId, mode },
      idempotencyKey: `agent:${executionId}:${mode}:${Date.now()}`,
    });
  }

  async cancelExecution(userId: string, id: string) {
    const execution = await this.requireOwned(userId, id);
    if (
      execution.status === EXECUTION_STATUS.succeeded ||
      execution.status === EXECUTION_STATUS.cancelled
    ) {
      throw new BadRequestException(
        `Cannot cancel execution in status ${execution.status}`,
      );
    }

    await this.prisma.agentExecution.update({
      where: { id },
      data: {
        status: EXECUTION_STATUS.cancelled,
        completedAt: new Date(),
        error: 'Cancelled by user',
      },
    });
    await this.prisma.agentExecutionStep.updateMany({
      where: {
        executionId: id,
        status: {
          in: [
            STEP_STATUS.pending,
            STEP_STATUS.ready,
            STEP_STATUS.blocked,
            STEP_STATUS.running,
          ],
        },
      },
      data: { status: STEP_STATUS.cancelled },
    });

    return this.getExecution(userId, id);
  }

  private async requireOwned(userId: string, id: string) {
    const execution = await this.prisma.agentExecution.findFirst({
      where: { id, userId },
    });
    if (!execution) {
      throw new NotFoundException('Agent execution not found');
    }
    return execution;
  }

  private defaultAgentsForInstruction(instruction: string): string[] {
    const text = instruction.toLowerCase();
    const keys = new Set<string>(['career']);
    if (/discover|find|search|jobs|opportunit/.test(text)) keys.add('discovery');
    if (/match|rank|fit/.test(text)) keys.add('matching');
    if (/company|employer|research/.test(text)) keys.add('company_research');
    if (/referral/.test(text)) keys.add('referral');
    if (/outreach|email|hr|recruiter/.test(text)) keys.add('hr_outreach');
    if (/resume|cv/.test(text)) keys.add('resume');
    if (/apply|application|prepare/.test(text)) keys.add('application_prepare');
    if (keys.size === 1) {
      keys.add('discovery');
      keys.add('matching');
    }
    return [...keys];
  }

  private async buildPlan(
    instruction: string,
    agentKeys: string[],
  ): Promise<ExecutionPlan> {
    const defs = agentKeys
      .map((key) => this.registry.get(key))
      .filter(Boolean);

    const fallback = this.heuristicPlan(instruction, agentKeys);
    if (!this.llm.isConfigured()) {
      return fallback;
    }

    this.discoveryPulse.beginAiWork('agent_runtime');
    try {
      const raw = await this.llm.generateJson<{
        summary?: string;
        steps?: Array<{
          stepKey?: string;
          agentKey?: string;
          title?: string;
          dependsOn?: string[];
          requiresApproval?: boolean;
        }>;
        notes?: string[];
      }>(
        [
          'Create an agent workspace execution plan.',
          'Return ONLY JSON with keys summary, steps[], notes[].',
          'Each step needs stepKey, agentKey, title, dependsOn (string[]), requiresApproval (boolean).',
          'Only use these agent keys:',
          defs
            .map(
              (def) =>
                `${def!.key}: ${def!.description} capabilities=${def!.capabilities.join(',')}`,
            )
            .join('\n'),
          'Do not invent agents. Side-effect capabilities outreach.send and application.submit must requireApproval=true.',
          'Keep 3-8 steps. Planning only here — runtime runs after human approval via LangGraph domain tools.',
          `instruction=${instruction}`,
        ].join('\n'),
      );

      this.discoveryPulse.setAiProviderModel(
        this.llm.getLastUsedProvider(),
        this.llm.getLastUsedModel(),
      );

      const steps: PlannedStep[] = (raw.steps ?? [])
        .map((step, index) => {
          const agentKey = step.agentKey || agentKeys[index] || agentKeys[0];
          const def = this.registry.get(agentKey);
          if (!def) return null;
          const requiresApproval =
            Boolean(step.requiresApproval) ||
            def.requiresApprovalFor.length > 0;
          return {
            stepKey: step.stepKey || `step_${index + 1}_${agentKey}`,
            agentKey,
            title: step.title || def.name,
            dependsOn: Array.isArray(step.dependsOn) ? step.dependsOn : [],
            requiresApproval,
          } satisfies PlannedStep;
        })
        .filter((step): step is PlannedStep => Boolean(step));

      if (!steps.length) return fallback;

      return {
        summary: raw.summary || fallback.summary,
        steps,
        notes: [
          ...(raw.notes ?? []),
          'After approval, LangGraph runs domain tools only (no auto send/submit).',
        ],
      };
    } catch {
      return fallback;
    } finally {
      this.discoveryPulse.endAiWork({
        provider: this.llm.getLastUsedProvider(),
        model: this.llm.getLastUsedModel(),
      });
    }
  }

  private heuristicPlan(
    instruction: string,
    agentKeys: string[],
  ): ExecutionPlan {
    const steps: PlannedStep[] = [];
    let previous: string | null = null;

    for (const agentKey of agentKeys) {
      const def = this.registry.get(agentKey);
      if (!def) continue;
      const stepKey = `step_${steps.length + 1}_${agentKey}`;
      steps.push({
        stepKey,
        agentKey,
        title: def.name,
        dependsOn: previous ? [previous] : [],
        requiresApproval: def.requiresApprovalFor.length > 0,
      });
      previous = stepKey;
    }

    return {
      summary: `Plan for: ${instruction.slice(0, 180)}`,
      steps,
      notes: [
        'Deterministic plan (LLM unavailable or failed).',
        'After approval, LangGraph runs domain tools only (no auto send/submit).',
        'Domain services remain the only allowed side-effect path.',
      ],
    };
  }
}
