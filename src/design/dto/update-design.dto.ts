import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

class DesignViewportDto {
  @IsNumber()
  x: number;

  @IsNumber()
  y: number;

  @IsNumber()
  zoom: number;
}

class DesignGraphDto {
  @ApiPropertyOptional({ type: 'array', items: { type: 'object' } })
  @IsOptional()
  @IsArray()
  nodes?: Record<string, unknown>[];

  @ApiPropertyOptional({ type: 'array', items: { type: 'object' } })
  @IsOptional()
  @IsArray()
  edges?: Record<string, unknown>[];

  @ApiPropertyOptional({ type: DesignViewportDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DesignViewportDto)
  viewport?: DesignViewportDto;
}

export class UpdateDesignDto {
  @ApiPropertyOptional({ example: 'Checkout HLD' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ enum: ['HLD', 'LLD'] })
  @IsOptional()
  @IsIn(['HLD', 'LLD'])
  kind?: 'HLD' | 'LLD';

  @ApiPropertyOptional({ type: DesignGraphDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DesignGraphDto)
  graph?: DesignGraphDto;
}
