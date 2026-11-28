import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class IngestResumeFromUploadDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  uploadId!: string;

  @ApiPropertyOptional({
    example: 'Software Engineer CV',
    description: 'Display title for the PDF CV; defaults to original file name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;
}
