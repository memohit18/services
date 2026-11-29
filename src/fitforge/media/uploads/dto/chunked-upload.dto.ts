import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { UPLOAD_CATEGORIES } from '../../../../../db-schema/postgres/constants/fitforge-values';

export const CHUNKED_UPLOAD_PURPOSES = [
  'progress',
  'image',
  'resume',
  'general',
] as const;

export type ChunkedUploadPurpose = (typeof CHUNKED_UPLOAD_PURPOSES)[number];

export class InitChunkedUploadDto {
  @ApiProperty({ example: 'photo.webp' })
  @IsString()
  @MinLength(1)
  @MaxLength(180)
  fileName!: string;

  @ApiProperty({ example: 'image/webp' })
  @IsString()
  @MinLength(3)
  @MaxLength(128)
  contentType!: string;

  @ApiProperty({ example: 2_400_000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(15 * 1024 * 1024)
  size!: number;

  @ApiProperty({ enum: UPLOAD_CATEGORIES, example: 'progress' })
  @IsIn([...UPLOAD_CATEGORIES])
  category!: string;

  @ApiPropertyOptional({
    enum: CHUNKED_UPLOAD_PURPOSES,
    description:
      'Product purpose for this object (image ingest / resume / progress). Aside from folder-path deletes.',
  })
  @IsOptional()
  @IsIn([...CHUNKED_UPLOAD_PURPOSES])
  purpose?: ChunkedUploadPurpose;

  @ApiPropertyOptional({ enum: ['front', 'side', 'back'] })
  @IsOptional()
  @IsIn(['front', 'side', 'back'])
  photoType?: string;
}

export class ChunkedPartUrlDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  uploadId!: string;

  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  partNumber!: number;
}

export class ProxyChunkedUploadDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  uploadId!: string;

  @ApiProperty({ example: 1, default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  partNumber!: number;
}

export class ChunkedCompletedPartDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  partNumber!: number;

  @ApiProperty({ example: '"abc123"' })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  etag!: string;
}

export class CompleteChunkedUploadDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  uploadId!: string;

  @ApiProperty({ type: [ChunkedCompletedPartDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ChunkedCompletedPartDto)
  parts!: ChunkedCompletedPartDto[];
}

export class AbortChunkedUploadDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  uploadId!: string;
}
