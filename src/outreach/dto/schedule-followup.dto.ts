import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsOptional, IsString, MaxLength } from 'class-validator';

export class ScheduleFollowUpDto {
  @ApiProperty({ example: '2026-12-11T10:00:00.000Z' })
  @Type(() => Date)
  @IsDate()
  dueAt!: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
