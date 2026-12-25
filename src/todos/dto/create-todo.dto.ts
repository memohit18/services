import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  TODO_PRIORITIES,
  TODO_STATUSES,
  type TodoPriority,
  type TodoStatus,
} from '../../../db-schema/postgres/constants/todo-values';

/** Unlike IsOptional, still rejects null, which these columns cannot store. */
const IfSent = () => ValidateIf((_, value) => value !== undefined);
const IfNotNull = () => ValidateIf((_, value) => value != null);

export class CreateTodoDto {
  @ApiProperty({ example: 'Pay rent', maxLength: 200 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IfNotNull()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  @ApiPropertyOptional({ enum: TODO_STATUSES, default: 'todo' })
  @IfSent()
  @IsIn(TODO_STATUSES)
  status?: TodoStatus;

  @ApiPropertyOptional({ enum: TODO_PRIORITIES, default: 'normal' })
  @IfSent()
  @IsIn(TODO_PRIORITIES)
  priority?: TodoPriority;

  @ApiPropertyOptional({ example: '2026-12-31', nullable: true, type: String })
  @IfNotNull()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dueDate must be YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'dueDate must be a real date' })
  dueDate?: string | null;
}
