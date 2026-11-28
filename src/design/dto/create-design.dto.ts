import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateDesignDto {
  @ApiPropertyOptional({ example: 'Untitled design' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ enum: ['HLD', 'LLD'], example: 'HLD' })
  @IsOptional()
  @IsIn(['HLD', 'LLD'])
  kind?: 'HLD' | 'LLD';
}
