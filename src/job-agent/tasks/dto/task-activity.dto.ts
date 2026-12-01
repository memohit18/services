import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class AddBackgroundTaskCommentDto {
  @ApiProperty({ example: 'Retried from Agents after approving outreach step' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  message!: string;
}

export class ResolveBackgroundTaskDto {
  @ApiProperty({
    enum: ['acknowledged', 'resolved'],
    example: 'resolved',
  })
  @IsIn(['acknowledged', 'resolved'])
  resolution!: 'acknowledged' | 'resolved';

  @ApiPropertyOptional({
    example: 'Duplicate run after success — ignored',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  comment?: string;
}
