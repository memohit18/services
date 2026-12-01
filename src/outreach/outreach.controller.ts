import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { successResponse } from '../common/utils/api-response';
import { CreateOutreachDraftDto } from './dto/create-outreach-draft.dto';
import { ReviseOutreachDraftDto } from './dto/revise-outreach-draft.dto';
import { OutreachService } from './outreach.service';

@ApiTags('Outreach')
@ApiBearerAuth()
@Controller('job-agent/outreach')
export class OutreachController {
  constructor(private readonly outreachService: OutreachService) {}

  @Get()
  @ApiOperation({ summary: 'List outreach drafts for the current user' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.outreachService
      .list(user.userId)
      .then((data) => successResponse(data));
  }

  @Post('drafts')
  @ApiOperation({
    summary: 'Create an outreach draft (does not send)',
  })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateOutreachDraftDto,
  ) {
    return this.outreachService
      .create(user.userId, dto)
      .then((data) => successResponse(data, 'Outreach draft created'));
  }

  @Get('drafts/:id')
  @ApiOperation({ summary: 'Get an outreach draft' })
  get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.outreachService
      .get(user.userId, id)
      .then((data) => successResponse(data));
  }

  @Post('drafts/:id/revise')
  @ApiOperation({
    summary:
      'Revise a draft from user feedback (keeps draft, regenerates copy with profile context)',
  })
  revise(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviseOutreachDraftDto,
  ) {
    return this.outreachService
      .revise(user.userId, id, dto)
      .then((data) => successResponse(data, 'Outreach draft revised'));
  }

  @Post('drafts/:id/request-approval')
  @ApiOperation({
    summary: 'Move draft to awaiting_approval (explicit user review)',
  })
  requestApproval(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.outreachService
      .submitForApproval(user.userId, id)
      .then((data) => successResponse(data, 'Awaiting approval'));
  }

  @Post('drafts/:id/approve-send')
  @ApiOperation({
    summary:
      'Explicitly approve sending. Sends via Resend (same transactional email path as account verification) when configured.',
  })
  approveSend(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.outreachService
      .approveSend(user.userId, id)
      .then((data) =>
        successResponse(
          data,
          data.sendDeferred
            ? 'Approved (send deferred — Resend not configured)'
            : 'Approved and sent via email',
        ),
      );
  }

  @Post('drafts/:id/cancel')
  @ApiOperation({ summary: 'Cancel an outreach draft' })
  cancel(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.outreachService
      .cancel(user.userId, id)
      .then((data) => successResponse(data, 'Outreach cancelled'));
  }
}
