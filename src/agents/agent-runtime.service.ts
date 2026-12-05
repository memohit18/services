import { Injectable, Logger } from '@nestjs/common';
import {
  Annotation,
  END,
  MemorySaver,
  START,
  StateGraph,
} from '@langchain/langgraph';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  hydrateMemorySaverState,
  serializeMemorySaverState,
} from './checkpoint-codec';
import { AgentToolsService } from './agent-tools.service';
import {
  EXECUTION_STATUS,
  STEP_STATUS,
} from './agent.types';

const AgentGraphState = Annotation.Root({
  executionId: Annotation<string>,
  userId: Annotation<string>,
  instruction: Annotation<string>,
  shared: Annotation<Record<string, unknown>>({
    reducer: (left, right) => ({ ...left, ...right }),
    default: () => ({}),
  }),
  currentStepKey: Annotation<string | null>({
    reducer: (_left, right) => right,
    default: () => null,
  }),
  currentAgentKey: Annotation<string | null>({
    reducer: (_left, right) => right,
    default: () => null,
  }),
  status: Annotation<string>({
    reducer: (_left, right) => right,
    default: () => 'running',
  }),
  lastError: Annotation<string | null>({
    reducer: (_left, right) => right,
    default: () => null,
  }),
  log: Annotation<string[]>({
    reducer: (left, right) => left.concat(right),
    default: () => [],
  }),
});

type AgentGraphStateType = typeof AgentGraphState.State;

@Injectable()
export class AgentRuntimeService {
  private readonly logger = new Logger(AgentRuntimeService.name);
  private readonly checkpointer = new MemorySaver();
  private compiledGraph: ReturnType<AgentRuntimeService['buildGraph']> | null =
    null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tools: AgentToolsService,
  ) {}

  async runExecution(executionId: string): Promise<{
    status: string;
    log: string[];
    error?: string | null;
  }> {
    const execution = await this.prisma.agentExecution.findUnique({
      where: { id: executionId },
      include: { steps: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!execution) {
      throw new Error(`Agent execution ${executionId} not found`);
    }

    if (
      execution.status !== EXECUTION_STATUS.approved &&
      execution.status !== EXECUTION_STATUS.running &&
      execution.status !== EXECUTION_STATUS.failed
    ) {
      throw new Error(
        `Cannot run execution in status ${execution.status} (need approved/running/failed)`,
      );
    }

    // Resume path: re-open failed steps so the supervisor can retry them.
    if (execution.status === EXECUTION_STATUS.failed) {
      await this.resetFailedSteps(executionId);
    }

    await this.prisma.agentExecution.update({
      where: { id: executionId },
      data: {
        status: EXECUTION_STATUS.running,
        startedAt: execution.startedAt ?? new Date(),
        completedAt: null,
        error: null,
      },
    });

    // Phase 6: hydrate durable LangGraph checkpoint before invoke.
    hydrateMemorySaverState(execution.checkpointJson, this.checkpointer);

    const initialShared =
      (execution.resultJson as Record<string, unknown> | null)?.shared &&
      typeof (execution.resultJson as Record<string, unknown>).shared ===
        'object'
        ? ((execution.resultJson as Record<string, unknown>)
            .shared as Record<string, unknown>)
        : {};

    const graph = this.getGraph();
    try {
      const result = await graph.invoke(
        {
          executionId,
          userId: execution.userId,
          instruction: execution.instruction,
          shared: initialShared,
          currentStepKey: null,
          currentAgentKey: null,
          status: 'running',
          lastError: null,
          log: [`runtime.start:${executionId}`],
        },
        {
          configurable: { thread_id: executionId },
          recursionLimit: 40,
        },
      );

      await this.persistCheckpoint(executionId);

      return {
        status: result.status,
        log: result.log,
        error: result.lastError,
      };
    } catch (error) {
      await this.persistCheckpoint(executionId);
      throw error;
    }
  }

  private async persistCheckpoint(executionId: string) {
    const snapshot = serializeMemorySaverState(this.checkpointer);
    await this.prisma.agentExecution.update({
      where: { id: executionId },
      data: {
        checkpointJson: snapshot as Prisma.InputJsonValue,
      },
    });
  }

  private getGraph() {
    if (!this.compiledGraph) {
      this.compiledGraph = this.buildGraph();
    }
    return this.compiledGraph;
  }

  private buildGraph() {
    const graph = new StateGraph(AgentGraphState)
      .addNode('supervisor', (state) => this.supervisor(state))
      .addNode('execute_step', (state) => this.executeStep(state))
      .addNode('finish', (state) => this.finish(state))
      .addEdge(START, 'supervisor')
      .addConditionalEdges('supervisor', (state) => {
        if (state.status === 'failed') return 'finish';
        if (state.status === 'succeeded') return 'finish';
        if (state.currentStepKey) return 'execute_step';
        return 'finish';
      })
      .addEdge('execute_step', 'supervisor')
      .addEdge('finish', END);

    return graph.compile({ checkpointer: this.checkpointer });
  }

  private async supervisor(
    state: AgentGraphStateType,
  ): Promise<Partial<AgentGraphStateType>> {
    if (state.status === 'failed' || state.status === 'succeeded') {
      return {};
    }

    const steps = await this.prisma.agentExecutionStep.findMany({
      where: { executionId: state.executionId },
      orderBy: { sortOrder: 'asc' },
    });

    const ready = steps.filter((step) => step.status === STEP_STATUS.ready);
    if (ready.length) {
      const next = ready[0];
      return {
        currentStepKey: next.stepKey,
        currentAgentKey: next.agentKey,
        log: [`supervisor.next:${next.stepKey}:${next.agentKey}`],
      };
    }

    const hasFailed = steps.some((step) => step.status === STEP_STATUS.failed);
    const openStatuses = new Set<string>([
      STEP_STATUS.pending,
      STEP_STATUS.ready,
      STEP_STATUS.blocked,
      STEP_STATUS.running,
    ]);
    const hasOpen = steps.some((step) => openStatuses.has(step.status));

    if (hasFailed) {
      return {
        status: 'failed',
        currentStepKey: null,
        currentAgentKey: null,
        lastError: state.lastError || 'One or more steps failed',
        log: ['supervisor.failed'],
      };
    }

    if (hasOpen) {
      // Stuck blocked steps without failed deps — treat as failure.
      return {
        status: 'failed',
        currentStepKey: null,
        currentAgentKey: null,
        lastError: 'Execution stalled with blocked/pending steps',
        log: ['supervisor.stalled'],
      };
    }

    return {
      status: 'succeeded',
      currentStepKey: null,
      currentAgentKey: null,
      log: ['supervisor.succeeded'],
    };
  }

  private async executeStep(
    state: AgentGraphStateType,
  ): Promise<Partial<AgentGraphStateType>> {
    const stepKey = state.currentStepKey;
    const agentKey = state.currentAgentKey;
    if (!stepKey || !agentKey) {
      return {
        status: 'failed',
        lastError: 'Supervisor selected empty step',
        log: ['execute.missing_step'],
      };
    }

    const step = await this.prisma.agentExecutionStep.findUnique({
      where: {
        executionId_stepKey: {
          executionId: state.executionId,
          stepKey,
        },
      },
    });
    if (!step) {
      return {
        status: 'failed',
        lastError: `Step ${stepKey} not found`,
        log: [`execute.missing:${stepKey}`],
      };
    }

    await this.prisma.agentExecutionStep.update({
      where: { id: step.id },
      data: {
        status: STEP_STATUS.running,
        startedAt: new Date(),
        error: null,
      },
    });

    const shared = { ...state.shared };
    try {
      const output = await this.tools.runAgentTool(agentKey, {
        userId: state.userId,
        executionId: state.executionId,
        instruction: state.instruction,
        shared,
      });

      await this.prisma.agentExecutionStep.update({
        where: { id: step.id },
        data: {
          status: STEP_STATUS.succeeded,
          outputJson: output as Prisma.InputJsonValue,
          completedAt: new Date(),
        },
      });

      await this.prisma.agentArtifact.create({
        data: {
          executionId: state.executionId,
          stepKey,
          kind: 'step_output',
          title: `${step.title} output`,
          contentText:
            typeof output.note === 'string'
              ? output.note
              : `Completed ${agentKey}`,
          contentJson: output as Prisma.InputJsonValue,
        },
      });

      await this.unlockDependents(state.executionId, stepKey);

      await this.prisma.agentExecution.update({
        where: { id: state.executionId },
        data: {
          resultJson: {
            shared,
            lastStepKey: stepKey,
            lastAgentKey: agentKey,
          } as Prisma.InputJsonValue,
        },
      });

      return {
        shared,
        currentStepKey: null,
        currentAgentKey: null,
        log: [`execute.ok:${stepKey}`],
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Step execution failed';
      this.logger.warn(`Step ${stepKey} failed: ${message}`);

      await this.prisma.agentExecutionStep.update({
        where: { id: step.id },
        data: {
          status: STEP_STATUS.failed,
          error: message,
          completedAt: new Date(),
        },
      });

      return {
        status: 'failed',
        lastError: message,
        currentStepKey: null,
        currentAgentKey: null,
        log: [`execute.fail:${stepKey}:${message}`],
      };
    }
  }

  private async finish(
    state: AgentGraphStateType,
  ): Promise<Partial<AgentGraphStateType>> {
    const terminal =
      state.status === 'succeeded'
        ? EXECUTION_STATUS.succeeded
        : EXECUTION_STATUS.failed;

    await this.prisma.agentExecution.update({
      where: { id: state.executionId },
      data: {
        status: terminal,
        completedAt: new Date(),
        error: state.lastError,
        resultJson: {
          shared: state.shared,
          log: state.log,
          runtime: 'langgraph',
        } as Prisma.InputJsonValue,
      },
    });

    return {
      log: [`finish:${terminal}`],
    };
  }

  private async unlockDependents(executionId: string, completedStepKey: string) {
    const steps = await this.prisma.agentExecutionStep.findMany({
      where: { executionId },
    });
    const succeeded = new Set(
      steps
        .filter((step) => step.status === STEP_STATUS.succeeded)
        .map((step) => step.stepKey),
    );
    succeeded.add(completedStepKey);

    for (const step of steps) {
      if (step.status !== STEP_STATUS.blocked) continue;
      const deps = Array.isArray(step.dependsOn)
        ? (step.dependsOn as string[])
        : [];
      if (deps.length && deps.every((dep) => succeeded.has(dep))) {
        await this.prisma.agentExecutionStep.update({
          where: { id: step.id },
          data: { status: STEP_STATUS.ready },
        });
      }
    }
  }

  private async resetFailedSteps(executionId: string) {
    const steps = await this.prisma.agentExecutionStep.findMany({
      where: { executionId },
      orderBy: { sortOrder: 'asc' },
    });
    const succeeded = new Set(
      steps
        .filter((step) => step.status === STEP_STATUS.succeeded)
        .map((step) => step.stepKey),
    );

    for (const step of steps) {
      if (
        step.status !== STEP_STATUS.failed &&
        step.status !== STEP_STATUS.cancelled
      ) {
        continue;
      }
      const deps = Array.isArray(step.dependsOn)
        ? (step.dependsOn as string[])
        : [];
      const ready =
        !deps.length || deps.every((dep) => succeeded.has(dep));
      await this.prisma.agentExecutionStep.update({
        where: { id: step.id },
        data: {
          status: ready ? STEP_STATUS.ready : STEP_STATUS.blocked,
          error: null,
          completedAt: null,
          startedAt: null,
        },
      });
    }
  }
}
