import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ReviseOutreachDraftDto {
  @ApiProperty({
    description:
      'User feedback describing what to change in the outreach draft',
    example:
      'Make it shorter, mention NestJS/PostgreSQL, and keep a confident tone.',
  })
  @IsString()
  @MinLength(3)
  @MaxLength(4000)
  feedback: string;

  @ApiPropertyOptional({
    description: 'Optional subject hint; otherwise regenerated with feedback',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  subjectHint?: string;
}
