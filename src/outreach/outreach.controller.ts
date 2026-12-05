import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { successResponse } from '../common/utils/api-response';
import { CreateOutreachDraftDto } from './dto/create-outreach-draft.dto';
import { GmailTestSendDto } from './dto/gmail-test-send.dto';
import { ReviseOutreachDraftDto } from './dto/revise-outreach-draft.dto';
import { ScheduleFollowUpDto } from './dto/schedule-followup.dto';
import { GmailService } from './gmail.service';
import { OutreachService } from './outreach.service';

@ApiTags('Outreach')
@ApiBearerAuth()
@Controller('job-agent/outreach')
export class OutreachController {
  constructor(
    private readonly outreachService: OutreachService,
    private readonly gmail: GmailService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List outreach drafts for the current user' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.outreachService
      .list(user.userId)
      .then((data) => successResponse(data));
  }

  @Get('gmail/status')
  @ApiOperation({
    summary: 'Gmail connect status (send-as-you using login Google client)',
  })
  gmailStatus(@CurrentUser() user: CurrentUserPayload) {
    return this.gmail
      .getStatus(user.userId)
      .then((data) => successResponse(data));
  }

  @Post('gmail/connect')
  @ApiOperation({
    summary:
      'Start Gmail OAuth (same Google client as login + gmail.send + gmail.readonly)',
  })
  gmailConnect(@CurrentUser() user: CurrentUserPayload) {
    return successResponse(
      this.gmail.createConnectUrl(user.userId),
      'Open authUrl to connect Gmail send access',
    );
  }

  @Public()
  @Get('gmail/callback')
  @ApiOperation({ summary: 'OAuth callback from Google (public; state-signed)' })
  async gmailCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Res() res: Response,
  ) {
    const result = await this.gmail.handleCallback({ code, state, error });
    return res.redirect(result.redirectUrl);
  }

  @Post('gmail/disconnect')
  @ApiOperation({ summary: 'Disconnect stored Gmail OAuth tokens' })
  gmailDisconnect(@CurrentUser() user: CurrentUserPayload) {
    return this.gmail
      .disconnect(user.userId)
      .then((data) => successResponse(data, 'Gmail disconnected'));
  }

  @Post('gmail/test-send')
  @ApiOperation({
    summary:
      'Send a validation email from the connected Gmail (From = your mailbox)',
  })
  async gmailTestSend(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: GmailTestSendDto,
  ) {
    const status = await this.gmail.getStatus(user.userId);
    const destination = dto.to?.trim() || status.connection?.email;
    if (!destination) {
      throw new BadRequestException('Connect Gmail first (or pass { to })');
    }
    const data = await this.gmail.sendTestEmail(user.userId, destination);
    return successResponse(data, 'Test email sent from your Gmail');
  }

  @Post('drafts')
  @ApiOperation({ summary: 'Create an outreach draft (does not send)' })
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
      'Approve and send via connected Gmail (From = your address). Defers if not connected.',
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
            ? 'Approved (send deferred — connect Gmail)'
            : 'Approved and sent from your Gmail',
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

  @Get('follow-ups')
  @ApiOperation({ summary: 'List outreach follow-up reminders' })
  listFollowUps(@CurrentUser() user: CurrentUserPayload) {
    return this.outreachService
      .listFollowUps(user.userId)
      .then((data) => successResponse(data));
  }

  @Post('drafts/:id/follow-ups')
  @ApiOperation({
    summary:
      'Schedule a follow-up reminder (does not send until explicitly approved)',
  })
  scheduleFollowUp(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScheduleFollowUpDto,
  ) {
    return this.outreachService
      .scheduleFollowUp(user.userId, id, dto)
      .then((data) => successResponse(data, 'Follow-up scheduled'));
  }

  @Post('follow-ups/:id/request-approval')
  @ApiOperation({ summary: 'Mark follow-up as awaiting send approval' })
  requestFollowUpApproval(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.outreachService
      .requestFollowUpApproval(user.userId, id)
      .then((data) => successResponse(data, 'Follow-up awaiting approval'));
  }

  @Post('follow-ups/:id/approve-send')
  @ApiOperation({
    summary: 'Approve and send follow-up via connected Gmail',
  })
  approveFollowUpSend(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.outreachService
      .approveFollowUpSend(user.userId, id)
      .then((data) => successResponse(data, 'Follow-up sent'));
  }

  @Post('follow-ups/:id/cancel')
  @ApiOperation({ summary: 'Cancel a pending follow-up' })
  cancelFollowUp(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.outreachService
      .cancelFollowUp(user.userId, id)
      .then((data) => successResponse(data, 'Follow-up cancelled'));
  }
}
