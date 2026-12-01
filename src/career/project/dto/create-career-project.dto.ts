import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

function emptyToUndefined({ value }: { value: unknown }) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateCareerProjectDto {
  @ApiProperty({ example: 'ThinkTank Career Agent' })
  @IsString()
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional({
    example: 'Job discovery and referral workflow for ThinkTank.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string;

  @ApiPropertyOptional({ example: ['Next.js', 'NestJS'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  technologies?: string[];

  @ApiPropertyOptional({ example: ['Shipped MVP in 6 weeks'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  achievements?: string[];

  @ApiPropertyOptional({ example: 'https://github.com/example/project' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsUrl({ require_protocol: true })
  githubUrl?: string;

  @ApiPropertyOptional({ example: 'https://example.dev' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsUrl({ require_protocol: true })
  liveUrl?: string;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder?: number;
}
