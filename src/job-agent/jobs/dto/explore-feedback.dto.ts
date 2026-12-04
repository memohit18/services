import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export const EXPLORE_FEEDBACK_OUTCOMES = ['applied', 'skipped'] as const;
export const EXPLORE_SKIP_REASONS = ['location', 'low_pay', 'custom'] as const;

export type ExploreFeedbackOutcome = (typeof EXPLORE_FEEDBACK_OUTCOMES)[number];
export type ExploreSkipReason = (typeof EXPLORE_SKIP_REASONS)[number];

export class ExploreFeedbackDto {
  @ApiProperty({ enum: EXPLORE_FEEDBACK_OUTCOMES, example: 'skipped' })
  @IsString()
  @IsIn(EXPLORE_FEEDBACK_OUTCOMES)
  outcome: ExploreFeedbackOutcome;

  @ApiPropertyOptional({
    enum: EXPLORE_SKIP_REASONS,
    example: 'location',
    description: 'Required when outcome is skipped',
  })
  @ValidateIf((dto: ExploreFeedbackDto) => dto.outcome === 'skipped')
  @IsString()
  @IsIn(EXPLORE_SKIP_REASONS)
  reason?: ExploreSkipReason;

  @ApiPropertyOptional({
    example: 'Pay was below my target for this seniority',
    description: 'Required when reason is custom; optional otherwise',
  })
  @ValidateIf(
    (dto: ExploreFeedbackDto) =>
      dto.outcome === 'skipped' && dto.reason === 'custom',
  )
  @IsString()
  @MaxLength(500)
  message?: string;

  @ApiPropertyOptional({ example: 'Optional extra context' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
