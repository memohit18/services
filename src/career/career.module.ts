import { Module } from '@nestjs/common';
import { UploadsModule } from '../fitforge/media/uploads/uploads.module';
import { CareerController } from './career.controller';
import { CareerService } from './career.service';
import { CareerEducationController } from './education/education.controller';
import { CareerEducationService } from './education/education.service';
import { CareerExperienceController } from './experience/experience.controller';
import { CareerExperienceService } from './experience/experience.service';
import { CareerPreferencesController } from './preferences/preferences.controller';
import { CareerPreferencesService } from './preferences/preferences.service';
import { CareerProfileController } from './profile/profile.controller';
import { CareerProfileService } from './profile/profile.service';
import { CareerProjectController } from './project/project.controller';
import { CareerProjectService } from './project/project.service';
import { ResumeParserService } from './resume/parser.service';
import { ResumeController } from './resume/resume.controller';
import { ResumeService } from './resume/resume.service';
import { CareerSkillController } from './skill/skill.controller';
import { CareerSkillService } from './skill/skill.service';

@Module({
  imports: [UploadsModule],
  controllers: [
    CareerController,
    CareerProfileController,
    CareerPreferencesController,
    CareerExperienceController,
    CareerSkillController,
    CareerEducationController,
    CareerProjectController,
    ResumeController,
  ],
  providers: [
    CareerService,
    CareerProfileService,
    CareerPreferencesService,
    CareerExperienceService,
    CareerSkillService,
    CareerEducationService,
    CareerProjectService,
    ResumeService,
    ResumeParserService,
  ],
  exports: [
    CareerService,
    CareerProfileService,
    CareerPreferencesService,
    CareerExperienceService,
    CareerSkillService,
    CareerEducationService,
    CareerProjectService,
    ResumeService,
  ],
})
export class CareerModule {}
