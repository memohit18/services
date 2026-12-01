import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateAgentExecutionDto {
  @ApiProperty({
    example:
      'Find remote backend opportunities, research companies, and prepare outreach for top matches.',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(4000)
  instruction: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['discovery', 'matching', 'company_research', 'hr_outreach'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  agentKeys?: string[];
}
