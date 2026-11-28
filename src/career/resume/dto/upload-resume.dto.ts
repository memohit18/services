import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UploadResumeDto {
  @ApiPropertyOptional({
    example: 'Software Engineer CV',
    description: 'Display title for the PDF CV; defaults to original file name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;
}
