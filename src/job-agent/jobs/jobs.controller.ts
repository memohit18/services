import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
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

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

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
