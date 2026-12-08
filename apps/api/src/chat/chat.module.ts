import { Module } from '@nestjs/common';
import { RelationshipsModule } from '../relationships/relationships.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({
  imports: [RelationshipsModule],
  controllers: [ChatController],
  providers: [ChatService],
})
export class ChatModule {}
