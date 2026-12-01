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
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { successResponse } from '../../common/utils/api-response';
import { CreateCareerProjectDto } from './dto/create-career-project.dto';
import { UpdateCareerProjectDto } from './dto/update-career-project.dto';
import { CareerProjectService } from './project.service';

@ApiTags('Career Projects')
@ApiBearerAuth()
@Controller('career/projects')
export class CareerProjectController {
  constructor(private readonly careerProjectService: CareerProjectService) {}

  @Get()
  @ApiOperation({ summary: 'List career projects' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.careerProjectService
      .list(user.userId)
      .then((data) => successResponse(data));
  }

  @Post()
  @ApiOperation({ summary: 'Create career project' })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateCareerProjectDto,
  ) {
    return this.careerProjectService
      .create(user.userId, dto)
      .then((data) => successResponse(data, 'Career project created'));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update career project' })
  update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareerProjectDto,
  ) {
    return this.careerProjectService
      .update(user.userId, id, dto)
      .then((data) => successResponse(data, 'Career project updated'));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete career project' })
  remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.careerProjectService
      .remove(user.userId, id)
      .then((data) => successResponse(data, 'Career project deleted'));
  }
}
