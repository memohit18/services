import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, ValidateNested } from 'class-validator';
import { PermissionEntryDto } from './permission-entry.dto';

export class UpdatePermissionDto {
  @ApiProperty({
    type: [PermissionEntryDto],
    example: [
      { name: 'design', permission: 'write' },
      { name: 'career', permission: true },
    ],
  })
  @IsArray()
  @ArrayMinSize(0)
  @ValidateNested({ each: true })
  @Type(() => PermissionEntryDto)
  permissions: PermissionEntryDto[];
}
