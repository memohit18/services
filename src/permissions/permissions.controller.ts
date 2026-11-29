import {
  Body,
  Controller,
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
import { CreatePermissionDto } from './dto/create-permission.dto';
import { UpdatePermissionDto } from './dto/update-permission.dto';
import { PermissionsService } from './permissions.service';

@ApiTags('Permissions')
@ApiBearerAuth()
@Controller('permissions')
export class PermissionsController {
  constructor(private readonly permissionsService: PermissionsService) {}

  @Get()
  @ApiOperation({ summary: 'List all user permission records' })
  list() {
    return this.permissionsService
      .list()
      .then((data) => successResponse(data));
  }

  @Get('me')
  @ApiOperation({
    summary:
      'Get the current user permission record (workspace layout + theme prefs)',
  })
  getMine(@CurrentUser() user: CurrentUserPayload) {
    return this.permissionsService
      .getMine(user.userId)
      .then((data) => successResponse(data));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a permission record by id' })
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.permissionsService
      .getById(id)
      .then((data) => successResponse(data));
  }

  @Post()
  @ApiOperation({
    summary:
      'Upsert permission record for a user (defaults to current user). Stores workspace layout + theme as permission entries.',
  })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreatePermissionDto,
  ) {
    return this.permissionsService
      .create(user.userId, dto)
      .then((data) => successResponse(data, 'Permission record saved'));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update permissions JSON for a record' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePermissionDto,
  ) {
    return this.permissionsService
      .update(id, dto)
      .then((data) => successResponse(data, 'Permission record updated'));
  }
}
