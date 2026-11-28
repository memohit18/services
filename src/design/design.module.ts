import { Module } from '@nestjs/common';
import { DesignController } from './design.controller';
import { DesignService } from './design.service';
import { DesignRepository } from './repositories/design.repository';

@Module({
  controllers: [DesignController],
  providers: [DesignService, DesignRepository],
  exports: [DesignService, DesignRepository],
})
export class DesignModule {}
