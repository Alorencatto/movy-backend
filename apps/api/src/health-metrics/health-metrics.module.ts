import { Module } from '@nestjs/common';
import { RelationshipsModule } from '../relationships/relationships.module';
import { HealthMetricsController } from './health-metrics.controller';
import { HealthMetricsService } from './health-metrics.service';

@Module({
  imports: [RelationshipsModule],
  controllers: [HealthMetricsController],
  providers: [HealthMetricsService],
})
export class HealthMetricsModule {}
