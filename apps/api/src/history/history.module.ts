import { Module } from '@nestjs/common';
import { RelationshipsModule } from '../relationships/relationships.module';
import { HistoryController } from './history.controller';
import { HistoryService } from './history.service';
import { ProgressSummaryService } from './progress-summary.service';

@Module({
  imports: [RelationshipsModule],
  controllers: [HistoryController],
  providers: [HistoryService, ProgressSummaryService],
  exports: [HistoryService, ProgressSummaryService],
})
export class HistoryModule {}
