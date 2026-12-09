import { Module } from '@nestjs/common';
import { RelationshipsModule } from '../relationships/relationships.module';
import { WorkoutCompletionsController } from './workout-completions.controller';
import { WorkoutCompletionsService } from './workout-completions.service';

@Module({
  imports: [RelationshipsModule],
  controllers: [WorkoutCompletionsController],
  providers: [WorkoutCompletionsService],
  exports: [WorkoutCompletionsService],
})
export class WorkoutCompletionsModule {}
