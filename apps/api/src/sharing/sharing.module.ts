import { Module } from '@nestjs/common';
import { RelationshipsModule } from '../relationships/relationships.module';
import { RoutinesModule } from '../routines/routines.module';
import { SharingController } from './sharing.controller';
import { SharingService } from './sharing.service';

@Module({
  imports: [RoutinesModule, RelationshipsModule],
  controllers: [SharingController],
  providers: [SharingService],
})
export class SharingModule {}
