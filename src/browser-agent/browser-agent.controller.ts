import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { successResponse } from '../common/utils/api-response';
import { BrowserAgentService } from './browser-agent.service';

class CreateBrowserSessionDto {
  @ApiProperty({ example: 'linkedin' })
  @IsString()
  @MaxLength(40)
  platformKey!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;
}

class EnqueueBrowserTaskDto {
  @ApiProperty({ example: 'observe_page' })
  @IsString()
  @MaxLength(80)
  kind!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsObject()
  payloadJson?: Record<string, unknown>;
}

@ApiTags('Browser Agent')
@ApiBearerAuth()
@Controller('job-agent/browser')
export class BrowserAgentController {
  constructor(private readonly browserAgent: BrowserAgentService) {}

  @Get('sessions')
  @ApiOperation({ summary: 'List supervised browser sessions for the user' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.browserAgent
      .listSessions(user.userId)
      .then((data) => successResponse(data));
  }

  @Post('sessions')
  @ApiOperation({
    summary:
      'Create a supervised browser session record (Playwright runs out-of-process)',
  })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateBrowserSessionDto,
  ) {
    return this.browserAgent
      .createSession(user.userId, dto)
      .then((data) => successResponse(data, 'Browser session created'));
  }

  @Post('sessions/:id/tasks')
  @ApiOperation({
    summary: 'Enqueue a browser task (approval-gated; CAPTCHA bypass forbidden)',
  })
  enqueueTask(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnqueueBrowserTaskDto,
  ) {
    return this.browserAgent
      .enqueueTask(user.userId, id, dto)
      .then((data) => successResponse(data, 'Browser task awaiting approval'));
  }

  @Post('tasks/:id/approve')
  @ApiOperation({ summary: 'Approve a browser task for the external worker' })
  approve(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.browserAgent
      .approveTask(user.userId, id)
      .then((data) => successResponse(data, 'Browser task approved'));
  }
}
