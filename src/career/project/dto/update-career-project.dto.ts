import { PartialType } from '@nestjs/swagger';
import { CreateCareerProjectDto } from './create-career-project.dto';

export class UpdateCareerProjectDto extends PartialType(
  CreateCareerProjectDto,
) {}
