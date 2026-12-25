import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../../../common/decorators/current-user.decorator';
import { successResponse } from '../../../../common/utils/api-response';
import { calendarDay, dayBounds } from '../../../shared/utils/calendar-day';
import { HydrationLogRepository } from '../../../tracking/checkins/repositories/hydration-log.repository';
import { HydrationService } from '../../../tracking/checkins/services/hydration.service';
import { LogHydrationDto } from '../dto/log-hydration.dto';

@ApiTags('Hydration')
@ApiBearerAuth()
@Controller('hydration')
export class HydrationController {
  constructor(
    private readonly hydrationService: HydrationService,
    private readonly hydrationLogRepository: HydrationLogRepository,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Log water intake (updates daily check-in immediately)' })
  log(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: LogHydrationDto,
  ) {
    return this.hydrationService
      .log(user.userId, dto.amountMl)
      .then(({ log, hydration, checkin }) =>
        successResponse({ log, hydration, checkin }, 'Hydration logged'),
      );
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Remove a water entry logged by mistake' })
  remove(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.hydrationService
      .remove(user.userId, id)
      .then((data) => successResponse(data, 'Water entry removed'));
  }

  @Get('today')
  @ApiOperation({ summary: "Today's hydration total + events" })
  async today(@CurrentUser() user: CurrentUserPayload) {
    const { start, end } = dayBounds();
    const logs = await this.hydrationLogRepository.findForDay(
      user.userId,
      start,
      end,
    );
    const currentMl = logs.reduce((sum, l) => sum + l.amountMl, 0);
    return successResponse({
      date: calendarDay().toISOString().slice(0, 10),
      ...this.hydrationService.formatHydration(currentMl),
      events: logs.map((l) => ({
        id: l.id,
        amountMl: l.amountMl,
        loggedAt: l.loggedAt,
      })),
    });
  }
}
