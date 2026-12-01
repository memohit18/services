import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class EnqueueMaintainDto {
  @ApiPropertyOptional({
    example: 'manual-health-check',
    description: 'Optional reason recorded on the task payload',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}
