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
    example: 'a1111111-1111-4111-8111-111111111001',
    description: 'JobSourceDefinition id (RFC-4122 UUID v4)',
  })
  @IsUUID('4')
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
