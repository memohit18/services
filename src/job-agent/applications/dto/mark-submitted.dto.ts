import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class MarkSubmittedDto {
  @ApiPropertyOptional({
    example: 'Submitted manually on Greenhouse after review',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
