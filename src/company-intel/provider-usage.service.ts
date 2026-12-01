import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ProviderUsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  dayKey(date = new Date()) {
    return date.toISOString().slice(0, 10);
  }

  dailyLimit() {
    return Math.max(
      0,
      this.config.get<number>('jobAgent.providerDailyLimit') ?? 50,
    );
  }

  async getUsage(provider: string) {
    const dayKey = this.dayKey();
    const row = await this.prisma.providerUsageCounter.findUnique({
      where: {
        provider_dayKey: { provider, dayKey },
      },
    });
    const used = row?.callCount ?? 0;
    const limit = this.dailyLimit();
    return {
      provider,
      dayKey,
      used,
      limit,
      remaining: Math.max(0, limit - used),
      exhausted: used >= limit,
    };
  }

  async tryConsume(provider: string) {
    const usage = await this.getUsage(provider);
    if (usage.exhausted) {
      return { allowed: false as const, usage };
    }

    const dayKey = usage.dayKey;
    await this.prisma.providerUsageCounter.upsert({
      where: {
        provider_dayKey: { provider, dayKey },
      },
      create: {
        provider,
        dayKey,
        callCount: 1,
      },
      update: {
        callCount: { increment: 1 },
      },
    });

    return {
      allowed: true as const,
      usage: {
        ...usage,
        used: usage.used + 1,
        remaining: Math.max(0, usage.remaining - 1),
        exhausted: usage.used + 1 >= usage.limit,
      },
    };
  }
}
