import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { HydrationLogRepository } from '../repositories/hydration-log.repository';
import { DailyAggregatorService } from './daily-aggregator.service';
import { calendarDay } from '../../../shared/utils/calendar-day';

const HYDRATION_TARGET_ML = 4000;

@Injectable()
export class HydrationService {
  constructor(
    private readonly hydrationLogRepository: HydrationLogRepository,
    private readonly dailyAggregator: DailyAggregatorService,
  ) {}

  async log(userId: string, amountMl: number, loggedAt?: Date) {
    if (!Number.isFinite(amountMl) || amountMl <= 0) {
      throw new BadRequestException('amountMl must be a positive number');
    }

    const at = loggedAt ?? new Date();
    const log = await this.hydrationLogRepository.create({
      user: { connect: { id: userId } },
      amountMl: Math.round(amountMl),
      loggedAt: at,
    });

    const checkin = await this.dailyAggregator.rebuildForDate(
      userId,
      calendarDay(at),
    );

    return {
      log,
      checkin,
      hydration: this.formatHydration(checkin.waterIntakeMl ?? 0),
    };
  }

  /** Removes one water entry and recalculates the day it was logged on. */
  async remove(userId: string, logId: string) {
    const log = await this.hydrationLogRepository.findById(logId, userId);
    if (!log) {
      throw new NotFoundException('Water entry not found');
    }
    await this.hydrationLogRepository.remove(logId, userId);

    const checkin = await this.dailyAggregator.rebuildForDate(
      userId,
      calendarDay(log.loggedAt),
    );

    return {
      checkin,
      hydration: this.formatHydration(checkin.waterIntakeMl ?? 0),
    };
  }

  formatHydration(currentMl: number) {
    return {
      currentMl,
      targetMl: HYDRATION_TARGET_ML,
      currentLiters: Math.round((currentMl / 1000) * 10) / 10,
      targetLiters: HYDRATION_TARGET_ML / 1000,
      percent: Math.min(
        100,
        Math.round((currentMl / HYDRATION_TARGET_ML) * 100),
      ),
    };
  }
}
