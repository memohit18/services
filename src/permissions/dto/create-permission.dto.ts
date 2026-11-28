import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { PermissionEntryDto } from './permission-entry.dto';

export class CreatePermissionDto {
  @ApiPropertyOptional({
    description: 'Target user id. Defaults to the authenticated user.',
  })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiProperty({
    type: [PermissionEntryDto],
    example: [{ name: 'design', permission: true }],
  })
  @IsArray()
  @ArrayMinSize(0)
  @ValidateNested({ each: true })
  @Type(() => PermissionEntryDto)
  permissions: PermissionEntryDto[];
}
