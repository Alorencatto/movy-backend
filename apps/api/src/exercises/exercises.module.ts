import { Module } from '@nestjs/common';
import { ExercisesController } from './exercises.controller';
import { ExercisesService } from './exercises.service';
import { MusclesController } from './muscles.controller';

@Module({
  controllers: [ExercisesController, MusclesController],
  providers: [ExercisesService],
  exports: [ExercisesService],
})
export class ExercisesModule {}
