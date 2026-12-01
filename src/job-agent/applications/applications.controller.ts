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
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { successResponse } from '../../common/utils/api-response';
import { ApplicationsService } from './applications.service';
import {
  CreateApplicationDto,
  CreateApplicationForJobDto,
} from './dto/create-application.dto';
import { MarkSubmittedDto } from './dto/mark-submitted.dto';

@ApiTags('Job Agent Applications')
@ApiBearerAuth()
@Controller('job-agent')
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Get('applications')
  @ApiOperation({ summary: 'List applications for the current user' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.applicationsService
      .list(user.userId)
      .then((data) => successResponse(data));
  }

  @Post('jobs/:jobPostingId/applications')
  @ApiOperation({
    summary: 'Create (or return existing) application for a job posting',
  })
  createForJob(
    @CurrentUser() user: CurrentUserPayload,
    @Param('jobPostingId', ParseUUIDPipe) jobPostingId: string,
    @Body() dto: CreateApplicationForJobDto,
  ) {
    return this.applicationsService
      .create(user.userId, { jobPostingId, resumeId: dto.resumeId })
      .then((data) => successResponse(data, 'Application created'));
  }

  @Post('applications')
  @ApiOperation({ summary: 'Create application from body.jobPostingId' })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateApplicationDto,
  ) {
    return this.applicationsService
      .create(user.userId, dto)
      .then((data) => successResponse(data, 'Application created'));
  }

  @Get('applications/:id')
  @ApiOperation({ summary: 'Get an application with artifacts/events' })
  get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.applicationsService
      .get(user.userId, id)
      .then((data) => successResponse(data));
  }

  @Post('applications/:id/prepare')
  @ApiOperation({
    summary:
      'Enqueue ja.prepare for tailored answers/cover letter + channel resolve (no submit)',
  })
  prepare(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.applicationsService
      .enqueuePrepare(user.userId, id)
      .then((data) => successResponse(data, 'Prepare queued'));
  }

  @Post('applications/:id/prepare/sync')
  @ApiOperation({
    summary: 'Prepare immediately (sync) — useful for local/UI smoke tests',
  })
  prepareSync(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.applicationsService
      .prepareSync(user.userId, id)
      .then((data) => successResponse(data, 'Application prepared'));
  }

  @Post('applications/:id/request-approval')
  @ApiOperation({ summary: 'Move prepared application to awaiting_approval' })
  requestApproval(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.applicationsService
      .requestApproval(user.userId, id)
      .then((data) => successResponse(data, 'Awaiting approval'));
  }

  @Post('applications/:id/approve')
  @ApiOperation({
    summary:
      'Approve application. Does NOT auto-submit; external submit stays manual/adapter-gated.',
  })
  approve(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.applicationsService
      .approve(user.userId, id)
      .then((data) =>
        successResponse(data, 'Approved (submit deferred — manual/adapter)'),
      );
  }

  @Post('applications/:id/mark-submitted')
  @ApiOperation({
    summary:
      'User confirms they submitted externally (or future adapter succeeded)',
  })
  markSubmitted(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkSubmittedDto,
  ) {
    return this.applicationsService
      .markSubmitted(user.userId, id, dto)
      .then((data) => successResponse(data, 'Marked submitted_external'));
  }
}
