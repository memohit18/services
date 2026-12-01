import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateSourceConnectionDto {
  @ApiPropertyOptional({ example: 'Primary Adzuna' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ example: { query: 'backend remote' } })
  @IsOptional()
  @IsObject()
  @Type(() => Object)
  configJson?: Record<string, unknown>;
}
