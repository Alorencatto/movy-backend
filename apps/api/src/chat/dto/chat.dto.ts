import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

class SendChatAttachmentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  mediaId!: string;
}

export class SendChatMessageDto {
  @ApiPropertyOptional({ example: 'Como foi o treino de hoje?', maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  body?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Links the message to a workout session of the student in this thread.',
  })
  @IsOptional()
  @IsUUID()
  workoutSessionId?: string | null;

  @ApiPropertyOptional({ type: [SendChatAttachmentDto], maxItems: 4 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => SendChatAttachmentDto)
  attachments?: SendChatAttachmentDto[];
}

class ChatAttachmentDto {
  @ApiProperty({ format: 'uuid' })
  mediaId!: string;

  @ApiProperty({ enum: ['IMAGE', 'VIDEO', 'AUDIO'] })
  kind!: string;

  @ApiProperty()
  mimeType!: string;

  @ApiProperty()
  byteSize!: number;

  @ApiProperty({ type: Number, nullable: true })
  durationSeconds!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  width!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  height!: number | null;

  @ApiProperty()
  url!: string;

  @ApiProperty({ type: String, nullable: true })
  thumbnailUrl!: string | null;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;
}

export class ChatMessageDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  threadId!: string;

  @ApiProperty({ format: 'uuid' })
  senderId!: string;

  @ApiProperty()
  body!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  deletedAt!: string | null;

  @ApiProperty({ type: [ChatAttachmentDto] })
  attachments!: ChatAttachmentDto[];
}

export class ChatMessagesPageDto {
  @ApiProperty({ type: [ChatMessageDto] })
  items!: ChatMessageDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

class ChatParticipantDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;
}

class ChatLastMessageDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  senderId!: string;

  @ApiProperty()
  body!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  deletedAt!: string | null;

  @ApiProperty({ enum: ['IMAGE', 'VIDEO', 'AUDIO'], nullable: true })
  attachmentKind!: string | null;
}

class ChatThreadSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  trainerId!: string;

  @ApiProperty({ format: 'uuid' })
  studentId!: string;

  @ApiProperty({ type: ChatParticipantDto })
  trainer!: ChatParticipantDto;

  @ApiProperty({ type: ChatParticipantDto })
  student!: ChatParticipantDto;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;

  @ApiProperty()
  unreadCount!: number;

  @ApiProperty({ type: ChatLastMessageDto, nullable: true })
  lastMessage!: ChatLastMessageDto | null;
}

export class ChatThreadsResponseDto {
  @ApiProperty({ type: [ChatThreadSummaryDto] })
  items!: ChatThreadSummaryDto[];
}

export class DeleteChatMessageDto {
  @ApiProperty({ example: true })
  deleted!: true;
}

export class ReportChatMessageDto {
  @ApiProperty({
    example: 'Conteúdo impróprio ou ofensivo',
    minLength: 1,
    maxLength: 500,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class ReportChatMessageResponseDto {
  @ApiProperty({ example: true })
  reported!: boolean;
}
