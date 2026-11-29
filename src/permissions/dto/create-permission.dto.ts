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
    description:
      'Preference entries. Workspace/theme use string values, e.g. colorTheme, sidebarMode, contentAlignment.',
    example: [
      { name: 'colorTheme', permission: 'studio' },
      { name: 'sidebarMode', permission: 'dynamic' },
      { name: 'contentAlignment', permission: 'full' },
    ],
  })
  @IsArray()
  @ArrayMinSize(0)
  @ValidateNested({ each: true })
  @Type(() => PermissionEntryDto)
  permissions: PermissionEntryDto[];
}
