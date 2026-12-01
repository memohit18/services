import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateIf,
} from 'class-validator';

function emptyToUndefined({ value }: { value: unknown }) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

export class ImportJobDto {
  @ApiPropertyOptional({ example: 'https://boards.greenhouse.io/acme/jobs/123' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsUrl({ require_protocol: true })
  sourceUrl?: string;

  @ApiPropertyOptional({ example: 'Senior Backend Engineer' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  title?: string;

  @ApiPropertyOptional({ example: 'Acme Corp' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  companyName?: string;

  @ApiPropertyOptional({ example: 'Remote - India' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  locationText?: string;

  @ApiProperty({
    example: 'We are hiring a NestJS engineer for a remote India role...',
  })
  @IsString()
  @MaxLength(50000)
  descriptionText: string;

  @ApiPropertyOptional({ example: 'https://boards.greenhouse.io/acme/jobs/123' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsUrl({ require_protocol: true })
  applyUrl?: string;
}
