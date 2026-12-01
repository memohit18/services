import { PartialType } from '@nestjs/swagger';
import { CreateCareerEducationDto } from './create-career-education.dto';

export class UpdateCareerEducationDto extends PartialType(
  CreateCareerEducationDto,
) {}
