import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class CreateApplicationDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  jobPostingId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Optional resume override; defaults to user default resume',
  })
  @IsOptional()
  @IsUUID('4')
  resumeId?: string;
}

export class CreateApplicationForJobDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Optional resume override; defaults to user default resume',
  })
  @IsOptional()
  @IsUUID('4')
  resumeId?: string;
}
