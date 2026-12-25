import { Module } from '@nestjs/common';
import { LlmModule } from '../../../common/ai/llm.module';
import { AuthModule } from '../../../auth/auth.module';
import { MealPlansModule } from '../../planning/meal-plans/meal-plans.module';
import { ImagesModule } from '../../media/images/images.module';
import { FoodsController } from './routes/foods.controller';
import { FoodsRepository } from './repositories/foods.repository';
import { FoodLookupService } from './services/food-lookup.service';
import { FoodPhotosService } from './services/food-photos.service';
import { FoodsService } from './services/foods.service';

@Module({
  imports: [AuthModule, MealPlansModule, LlmModule, ImagesModule],
  controllers: [FoodsController],
  providers: [
    FoodsService,
    FoodLookupService,
    FoodPhotosService,
    FoodsRepository,
  ],
  exports: [FoodsService, FoodsRepository],
})
export class FoodsModule {}
