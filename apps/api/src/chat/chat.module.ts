import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
import { RelationshipsModule } from '../relationships/relationships.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({
  imports: [RelationshipsModule, MediaModule],
  controllers: [ChatController],
  providers: [ChatService],
})
export class ChatModule {}
