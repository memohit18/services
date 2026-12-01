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
import { CreateCareerEducationDto } from './dto/create-career-education.dto';
import { UpdateCareerEducationDto } from './dto/update-career-education.dto';
import { CareerEducationService } from './education.service';

@ApiTags('Career Education')
@ApiBearerAuth()
@Controller('career/educations')
export class CareerEducationController {
  constructor(
    private readonly careerEducationService: CareerEducationService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List career education' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.careerEducationService
      .list(user.userId)
      .then((data) => successResponse(data));
  }

  @Post()
  @ApiOperation({ summary: 'Create career education' })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateCareerEducationDto,
  ) {
    return this.careerEducationService
      .create(user.userId, dto)
      .then((data) => successResponse(data, 'Career education created'));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update career education' })
  update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareerEducationDto,
  ) {
    return this.careerEducationService
      .update(user.userId, id, dto)
      .then((data) => successResponse(data, 'Career education updated'));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete career education' })
  remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.careerEducationService
      .remove(user.userId, id)
      .then((data) => successResponse(data, 'Career education deleted'));
  }
}
