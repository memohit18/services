import { PartialType } from '@nestjs/swagger';
import { CreateCareerExperienceDto } from './create-career-experience.dto';

export class UpdateCareerExperienceDto extends PartialType(
  CreateCareerExperienceDto,
) {}
