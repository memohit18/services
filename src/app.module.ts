import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LlmModule } from './common/ai/llm.module';
import { MailModule } from './common/email/mail.module';
import { ActivityLogsModule } from './activity-logs/activity-logs.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { MongoDBModule } from './mongodb/mongodb.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProfileModule } from './profile/profile.module';
import { QuestionsModule } from './questions/questions.module';
import { SubmissionsModule } from './submissions/submissions.module';
import { UserProgressModule } from './user-progress/user-progress.module';
import { RoadmapsModule } from './roadmaps/roadmaps.module';
import { FitforgeModule } from './fitforge/fitforge.module';
import { AgentsModule } from './agents/agents.module';
import { CareerModule } from './career/career.module';
import { CompanyIntelModule } from './company-intel/company-intel.module';
import { DesignModule } from './design/design.module';
import { BrowserAgentModule } from './browser-agent/browser-agent.module';
import { JobAgentModule } from './job-agent/job-agent.module';
import { OutreachModule } from './outreach/outreach.module';
import { PermissionsModule } from './permissions/permissions.module';
import { QueueModule } from './queue/queue.module';
import { TodosModule } from './todos/todos.module';
import configuration from './config/configuration';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      load: [configuration],
    }),
    LlmModule,
    MailModule,
    PrismaModule,
    QueueModule,
    MongoDBModule,
    AuthModule,
    ActivityLogsModule,
    HealthModule,
    ProfileModule,
    QuestionsModule,
    SubmissionsModule,
    UserProgressModule,
    RoadmapsModule,
    CareerModule,
    JobAgentModule,
    CompanyIntelModule,
    OutreachModule,
    BrowserAgentModule,
    AgentsModule,
    DesignModule,
    PermissionsModule,
    TodosModule,
    FitforgeModule,
  ],
})
export class AppModule {}

