import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional } from 'class-validator';

export class GmailTestSendDto {
  @ApiPropertyOptional({
    example: 'mohit2010sm@gmail.com',
    description: 'Destination for the test email (defaults to connected Gmail)',
  })
  @IsOptional()
  @IsEmail()
  to?: string;
}
