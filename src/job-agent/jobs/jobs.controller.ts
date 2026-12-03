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
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import {
  paginatedResponse,
  successResponse,
} from '../../common/utils/api-response';
import { ImportJobDto } from './dto/import-job.dto';
import { JobsService } from './jobs.service';

class ListJobsQueryDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number = 100;

  @ApiPropertyOptional({ example: 'active' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;
}

@ApiTags('Job Agent Jobs')
@ApiBearerAuth()
@Controller('job-agent/jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Get()
  @ApiOperation({ summary: 'List matched jobs for the current user' })
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: ListJobsQueryDto,
  ) {
    return this.jobsService.listForUser(user.userId, query).then((data) =>
      paginatedResponse(data.items, data.total, data.page, data.limit),
    );
  }

  @Get('insights')
  @ApiOperation({
    summary:
      'Trending roles/skills from discovery for skill-up suggestions on the dashboard',
  })
  insights(@CurrentUser() user: CurrentUserPayload) {
    return this.jobsService
      .discoveryInsights(user.userId)
      .then((data) => successResponse(data));
  }

  @Post('clear-feed')
  @ApiOperation({
    summary:
      'Clear job feed data for the current user (matches, apps, sync/raw). Keeps profile, prefs, resume, and source connections.',
  })
  clearFeed(@CurrentUser() user: CurrentUserPayload) {
    return this.jobsService
      .clearFeedForUser(user.userId)
      .then((data) => successResponse(data, 'Job feed cleared'));
  }

  @Post('import')
  @ApiOperation({
    summary: 'Manually import a job description/URL into canonical postings',
  })
  import(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: ImportJobDto,
  ) {
    return this.jobsService
      .importManual(user.userId, dto)
      .then((data) => successResponse(data, 'Job imported'));
  }

  @Post(':id/validate')
  @ApiOperation({ summary: 'Enqueue normalize/validate for a job posting' })
  validate(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.jobsService
      .enqueueValidate(user.userId, id)
      .then((data) => successResponse(data, 'Validate task enqueued'));
  }

  @Post(':id/match')
  @ApiOperation({
    summary: 'Enqueue AI/deterministic match for a job posting',
  })
  match(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.jobsService
      .enqueueMatch(user.userId, id)
      .then((data) => successResponse(data, 'Match task enqueued'));
  }

  @Post(':id/match/sync')
  @ApiOperation({
    summary: 'Run match synchronously (useful for debugging / immediate UI)',
  })
  matchSync(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.jobsService
      .matchNow(user.userId, id)
      .then((data) => successResponse(data, 'Match completed'));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a matched job posting for the current user' })
  get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.jobsService
      .getForUser(user.userId, id)
      .then((data) => successResponse(data));
  }
}
