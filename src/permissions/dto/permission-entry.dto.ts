import { ApiProperty } from '@nestjs/swagger';
import { IsDefined, IsString, MaxLength } from 'class-validator';

export class PermissionEntryDto {
  @ApiProperty({ example: 'design' })
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiProperty({
    description: 'Permission value — boolean flag or string level (e.g. read/write)',
    oneOf: [{ type: 'boolean' }, { type: 'string' }],
    example: true,
  })
  @IsDefined()
  permission: boolean | string;
}
