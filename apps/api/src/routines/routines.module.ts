import { Module } from '@nestjs/common';
import { ExercisesModule } from '../exercises/exercises.module';
import { RelationshipsModule } from '../relationships/relationships.module';
import { RoutinesController } from './routines.controller';
import { RoutinesService } from './routines.service';

@Module({
  imports: [RelationshipsModule, ExercisesModule],
  controllers: [RoutinesController],
  providers: [RoutinesService],
  exports: [RoutinesService],
})
export class RoutinesModule {}
