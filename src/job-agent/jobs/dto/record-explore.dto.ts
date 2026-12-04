import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString } from 'class-validator';

export const EXPLORE_CHANNELS = [
  'source',
  'view_role',
  'open_listing',
] as const;

export type ExploreChannel = (typeof EXPLORE_CHANNELS)[number];

export class RecordExploreDto {
  @ApiProperty({ enum: EXPLORE_CHANNELS, example: 'source' })
  @IsString()
  @IsIn(EXPLORE_CHANNELS)
  channel: ExploreChannel;
}
