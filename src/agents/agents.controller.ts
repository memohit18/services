import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { successResponse } from '../common/utils/api-response';
import { AgentOrchestratorService } from './agent-orchestrator.service';
import { CreateAgentExecutionDto } from './dto/create-agent-execution.dto';
import { DecideAgentApprovalDto } from './dto/decide-agent-approval.dto';

@ApiTags('Agent Workspace')
@ApiBearerAuth()
@Controller('agents')
export class AgentsController {
  constructor(private readonly orchestrator: AgentOrchestratorService) {}

  @Get('definitions')
  @ApiOperation({
    summary: 'List registered agent capability contracts (Phase 10 foundation)',
  })
  listDefinitions() {
    return successResponse(this.orchestrator.listDefinitions());
  }

  @Get('executions')
  @ApiOperation({ summary: 'List agent executions for the current user' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.orchestrator
      .listExecutions(user.userId)
      .then((data) => successResponse(data));
  }

  @Post('executions')
  @ApiOperation({
    summary:
      'Create an execution plan from an instruction (awaits approval before LangGraph run)',
  })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateAgentExecutionDto,
  ) {
    return this.orchestrator
      .createExecution(user.userId, dto)
      .then((data) => successResponse(data, 'Execution planned'));
  }

  @Get('executions/:id')
  @ApiOperation({ summary: 'Get an agent execution with steps/artifacts/approvals' })
  get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.orchestrator
      .getExecution(user.userId, id)
      .then((data) => successResponse(data));
  }

  @Post('executions/:id/cancel')
  @ApiOperation({ summary: 'Cancel a planned/approved execution' })
  cancel(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.orchestrator
      .cancelExecution(user.userId, id)
      .then((data) => successResponse(data, 'Execution cancelled'));
  }

  @Post('executions/:id/run')
  @ApiOperation({
    summary:
      'Enqueue LangGraph runtime for an approved (or failed) execution via ja.agent',
  })
  run(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.orchestrator
      .runExecution(user.userId, id)
      .then((data) => successResponse(data, 'Agent run enqueued'));
  }

  @Post('executions/:id/resume')
  @ApiOperation({
    summary: 'Resume a failed agent execution (retries failed steps via ja.agent)',
  })
  resume(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.orchestrator
      .resumeExecution(user.userId, id)
      .then((data) => successResponse(data, 'Agent resume enqueued'));
  }

  @Post('approvals/:id')
  @ApiOperation({
    summary:
      'Approve or reject an execution plan. Approval queues LangGraph runtime on ja.agent (send/submit still gated).',
  })
  decideApproval(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideAgentApprovalDto,
  ) {
    return this.orchestrator
      .decideApproval(user.userId, id, dto)
      .then((data) =>
        successResponse(
          data,
          dto.decision === 'approved'
            ? 'Plan approved; LangGraph runtime queued'
            : 'Plan rejected',
        ),
      );
  }
}
