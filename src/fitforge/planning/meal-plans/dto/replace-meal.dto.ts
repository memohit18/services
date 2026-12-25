import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class ReplaceMealDto {
  @ApiProperty({ format: 'uuid', description: 'Replacement FoodMaster id' })
  @IsUUID()
  foodId: string;

  @ApiPropertyOptional({ example: 1, description: 'Servings (default 1)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(50)
  quantity?: number;

  @ApiPropertyOptional({
    description: 'Also mark the other pending foods of this meal as skipped',
  })
  @IsOptional()
  @IsBoolean()
  skipRest?: boolean;
}
