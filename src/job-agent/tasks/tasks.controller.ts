import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import {
  paginatedResponse,
  successResponse,
} from '../../common/utils/api-response';
import { EnqueueMaintainDto } from './dto/enqueue-maintain.dto';
import { ListBackgroundTasksDto } from './dto/list-background-tasks.dto';
import {
  AddBackgroundTaskCommentDto,
  ResolveBackgroundTaskDto,
} from './dto/task-activity.dto';
import { BackgroundTasksService } from './tasks.service';

@ApiTags('Job Agent Tasks')
@ApiBearerAuth()
@Controller('job-agent/background-tasks')
export class BackgroundTasksController {
  constructor(private readonly backgroundTasksService: BackgroundTasksService) {}

  @Get()
  @ApiOperation({ summary: 'List background tasks for the current user' })
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: ListBackgroundTasksDto,
  ) {
    return this.backgroundTasksService.list(user.userId, query).then((data) =>
      paginatedResponse(data.items, data.total, data.page, data.limit),
    );
  }

  @Post('maintain')
  @ApiOperation({
    summary: 'Enqueue a maintain/health background task (Phase 2 smoke path)',
  })
  enqueueMaintain(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: EnqueueMaintainDto,
  ) {
    return this.backgroundTasksService
      .enqueueMaintain(user.userId, dto)
      .then((data) => successResponse(data, 'Maintain task enqueued'));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a background task with recent executions' })
  get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.backgroundTasksService
      .get(user.userId, id)
      .then((data) => successResponse(data));
  }

  @Get(':id/activities')
  @ApiOperation({ summary: 'List activity log (comments / resolve / mapped notes)' })
  listActivities(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.backgroundTasksService
      .listActivities(user.userId, id)
      .then((data) => successResponse(data));
  }

  @Post(':id/comments')
  @ApiOperation({ summary: 'Add a comment to the task activity log' })
  addComment(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddBackgroundTaskCommentDto,
  ) {
    return this.backgroundTasksService
      .addComment(user.userId, id, dto)
      .then((data) => successResponse(data, 'Comment added'));
  }

  @Post(':id/resolve')
  @ApiOperation({
    summary: 'Acknowledge or resolve a failed task (stores mapped code + activity)',
  })
  resolve(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveBackgroundTaskDto,
  ) {
    return this.backgroundTasksService
      .resolve(user.userId, id, dto)
      .then((data) => successResponse(data, 'Task resolution saved'));
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a queued or running background task' })
  cancel(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.backgroundTasksService
      .cancel(user.userId, id)
      .then((data) => successResponse(data, 'Background task cancelled'));
  }
}
