import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateIf,
} from 'class-validator';

const EXTENSION_PLATFORMS = [
  'linkedin',
  'naukri',
  'instahyre',
  'indeed',
  'greenhouse',
  'lever',
  'ashby',
  'manual',
] as const;

function emptyToUndefined({ value }: { value: unknown }) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

export class ExtensionIngestDto {
  @ApiProperty({ enum: EXTENSION_PLATFORMS })
  @IsIn([...EXTENSION_PLATFORMS])
  platformKey!: (typeof EXTENSION_PLATFORMS)[number];

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsUrl({ require_protocol: true })
  sourceUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  companyName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  locationText?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(50000)
  descriptionText!: string;

  @ApiPropertyOptional()
  @Transform(emptyToUndefined)
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsUrl({ require_protocol: true })
  applyUrl?: string;
}
