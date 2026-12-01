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
import { CreateCareerExperienceDto } from './dto/create-career-experience.dto';
import { UpdateCareerExperienceDto } from './dto/update-career-experience.dto';
import { CareerExperienceService } from './experience.service';

@ApiTags('Career Experience')
@ApiBearerAuth()
@Controller('career/experiences')
export class CareerExperienceController {
  constructor(
    private readonly careerExperienceService: CareerExperienceService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List career experiences' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.careerExperienceService
      .list(user.userId)
      .then((data) => successResponse(data));
  }

  @Post()
  @ApiOperation({ summary: 'Create career experience' })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateCareerExperienceDto,
  ) {
    return this.careerExperienceService
      .create(user.userId, dto)
      .then((data) => successResponse(data, 'Career experience created'));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update career experience' })
  update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareerExperienceDto,
  ) {
    return this.careerExperienceService
      .update(user.userId, id, dto)
      .then((data) => successResponse(data, 'Career experience updated'));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete career experience' })
  remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.careerExperienceService
      .remove(user.userId, id)
      .then((data) => successResponse(data, 'Career experience deleted'));
  }
}
