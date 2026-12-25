import { PartialType } from '@nestjs/swagger';
import { CreateTodoDto } from './create-todo.dto';

export class UpdateTodoDto extends PartialType(CreateTodoDto, {
  // null is not "left out": a title, status or priority cannot be null.
  skipNullProperties: false,
}) {}
