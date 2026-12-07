import { Module } from '@nestjs/common';
import { HistoryModule } from '../history/history.module';
import { RelationshipsModule } from '../relationships/relationships.module';
import { WorkoutSessionsController } from './workout-sessions.controller';
import { WorkoutSessionsService } from './workout-sessions.service';

@Module({
  imports: [RelationshipsModule, HistoryModule],
  controllers: [WorkoutSessionsController],
  providers: [WorkoutSessionsService],
})
export class WorkoutSessionsModule {}
