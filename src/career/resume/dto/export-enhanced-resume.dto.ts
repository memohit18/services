import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

class DraftSkillDto {
  @IsString()
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  level?: string | null;
}

class DraftExperienceDto {
  @IsString()
  @MaxLength(120)
  company!: string;

  @IsString()
  @MaxLength(120)
  role!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  startDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  endDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;
}

class DraftEducationDto {
  @IsString()
  @MaxLength(160)
  institution!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  degree?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  field?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  startDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  endDate?: string | null;
}

class EnhancedDraftDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  fullName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  headline?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1200)
  summary?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  email?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  location?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  links?: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DraftSkillDto)
  skills?: DraftSkillDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DraftExperienceDto)
  experience?: DraftExperienceDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DraftEducationDto)
  education?: DraftEducationDto[];
}

export class ExportEnhancedResumeDto {
  @ApiProperty({ description: 'Approved ATS draft from preview' })
  @IsObject()
  @ValidateNested()
  @Type(() => EnhancedDraftDto)
  draft!: EnhancedDraftDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;
}
