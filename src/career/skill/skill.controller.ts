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
import { CreateCareerSkillDto } from './dto/create-career-skill.dto';
import { UpdateCareerSkillDto } from './dto/update-career-skill.dto';
import { CareerSkillService } from './skill.service';

@ApiTags('Career Skills')
@ApiBearerAuth()
@Controller('career/skills')
export class CareerSkillController {
  constructor(private readonly careerSkillService: CareerSkillService) {}

  @Get()
  @ApiOperation({ summary: 'List career skills' })
  list(@CurrentUser() user: CurrentUserPayload) {
    return this.careerSkillService
      .list(user.userId)
      .then((data) => successResponse(data));
  }

  @Post()
  @ApiOperation({ summary: 'Create career skill' })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateCareerSkillDto,
  ) {
    return this.careerSkillService
      .create(user.userId, dto)
      .then((data) => successResponse(data, 'Career skill created'));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update career skill' })
  update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCareerSkillDto,
  ) {
    return this.careerSkillService
      .update(user.userId, id, dto)
      .then((data) => successResponse(data, 'Career skill updated'));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete career skill' })
  remove(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.careerSkillService
      .remove(user.userId, id)
      .then((data) => successResponse(data, 'Career skill deleted'));
  }
}
