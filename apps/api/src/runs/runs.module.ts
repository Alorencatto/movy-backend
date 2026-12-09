import { Module } from '@nestjs/common';
import { RelationshipsModule } from '../relationships/relationships.module';
import { RunMatchingService } from './run-matching.service';
import { RunsController } from './runs.controller';
import { RunsService } from './runs.service';

@Module({
  imports: [RelationshipsModule],
  controllers: [RunsController],
  providers: [RunsService, RunMatchingService],
  exports: [RunsService, RunMatchingService],
})
export class RunsModule {}
