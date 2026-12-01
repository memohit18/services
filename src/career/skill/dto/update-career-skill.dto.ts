import { PartialType } from '@nestjs/swagger';
import { CreateCareerSkillDto } from './create-career-skill.dto';

export class UpdateCareerSkillDto extends PartialType(CreateCareerSkillDto) {}
