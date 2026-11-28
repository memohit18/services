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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { successResponse } from '../common/utils/api-response';
import { DesignService } from './design.service';
import { CreateDesignDto } from './dto/create-design.dto';
import { UpdateDesignDto } from './dto/update-design.dto';

@ApiTags('Design')
@ApiBearerAuth()
@Controller('design')
export class DesignController {
  constructor(private readonly designService: DesignService) {}

  @Get()
  @ApiOperation({ summary: 'List designs for current user' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.designService
      .list(user.userId)
      .then((data) => successResponse(data));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a design by id' })
  getById(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.designService
      .getById(user.userId, id)
      .then((data) => successResponse(data));
  }

  @Post()
  @ApiOperation({ summary: 'Create a design' })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateDesignDto,
  ) {
    return this.designService
      .create(user.userId, dto)
      .then((data) => successResponse(data, 'Design created'));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a design' })
  update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDesignDto,
  ) {
    return this.designService
      .update(user.userId, id, dto)
      .then((data) => successResponse(data, 'Design updated'));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a design' })
  remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.designService
      .remove(user.userId, id)
      .then((data) => successResponse(data, 'Design deleted'));
  }
}
