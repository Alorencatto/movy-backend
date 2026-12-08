import { Module } from '@nestjs/common';
import { RelationshipsModule } from '../relationships/relationships.module';
import { HistoryController } from './history.controller';
import { HistoryService } from './history.service';

@Module({
  imports: [RelationshipsModule],
  controllers: [HistoryController],
  providers: [HistoryService],
  exports: [HistoryService],
})
export class HistoryModule {}
