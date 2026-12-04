import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class EnhanceResumeDto {
  @ApiProperty({
    description:
      'Job description, achievements, or notes to weave into the CV',
    example:
      'Emphasize NestJS, pg-boss, and India-remote experience for a Staff Backend role.',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(12000)
  context!: string;

  @ApiPropertyOptional({
    description: 'Optional title for the exported CV version',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;
}
