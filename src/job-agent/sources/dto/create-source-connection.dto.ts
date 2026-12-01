import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateSourceConnectionDto {
  @ApiProperty({
    example: '11111111-1111-1111-1111-111111111001',
    description: 'JobSourceDefinition id',
  })
  @IsUUID('all')
  sourceDefinitionId: string;

  @ApiPropertyOptional({ example: 'default' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    example: { query: 'nestjs remote', country: 'IN' },
  })
  @IsOptional()
  @IsObject()
  @Type(() => Object)
  configJson?: Record<string, unknown>;
}
