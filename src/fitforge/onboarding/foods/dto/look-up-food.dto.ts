import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class LookUpFoodDto {
  @ApiProperty({
    example: '3 sattu ke parathe',
    description: 'What was eaten, with the amount if known',
  })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  text!: string;
}

export class FindFoodPhotosDto {
  @ApiProperty({ example: 'Sattu Paratha' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;
}
