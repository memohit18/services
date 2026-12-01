import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateOutreachDraftDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  contactId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  jobPostingId?: string;

  @ApiPropertyOptional({ enum: ['job_specific', 'proactive'], default: 'job_specific' })
  @IsOptional()
  @IsIn(['job_specific', 'proactive'])
  kind?: 'job_specific' | 'proactive';

  @ApiPropertyOptional({
    description: 'Optional subject override; otherwise generated',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  subject?: string;

  @ApiPropertyOptional({
    description: 'Optional body override; otherwise generated',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  body?: string;
}
