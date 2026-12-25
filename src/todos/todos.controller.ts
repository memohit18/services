import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { successResponse } from '../common/utils/api-response';
import { CreateTodoDto } from './dto/create-todo.dto';
import { UpdateTodoDto } from './dto/update-todo.dto';
import { TodosService } from './todos.service';

@ApiTags('Todos')
@ApiBearerAuth()
@Controller('todos')
export class TodosController {
  constructor(private readonly todosService: TodosService) {}

  @Get()
  @ApiOperation({ summary: 'List my todos, most urgent first' })
  async list(@CurrentUser() user: CurrentUserPayload) {
    return successResponse(await this.todosService.list(user.userId));
  }

  @Post()
  @ApiOperation({ summary: 'Add a todo' })
  async create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateTodoDto,
  ) {
    return successResponse(
      await this.todosService.create(user.userId, dto),
      'Todo added',
    );
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a todo' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTodoDto,
  ) {
    return successResponse(
      await this.todosService.update(user.userId, id, dto),
      'Todo updated',
    );
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a todo' })
  async remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return successResponse(
      await this.todosService.remove(user.userId, id),
      'Todo deleted',
    );
  }
}
