import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@open-gym/domain';
import type { Response } from 'express';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import { ChatService } from './chat.service';
import {
  ReportChatMessageDto,
  ReportChatMessageResponseDto,
  SendChatMessageDto,
} from './dto/chat.dto';

@ApiTags('Chat')
@ApiBearerAuth()
@Controller()
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get('me/chat/threads')
  @ApiOperation({ summary: 'List chat threads for the authenticated user' })
  @ApiResponse({ status: 200, description: 'Chat threads' })
  listThreads(@CurrentUser() user: AuthUser) {
    return this.chatService.listMyThreads(user.id);
  }

  @Post('students/:id/chat/thread')
  @Roles(UserRole.PERSONAL)
  @ApiOperation({ summary: 'Open or get chat thread for an active student link' })
  @ApiResponse({ status: 201, description: 'Chat thread ready' })
  openStudentThread(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) studentId: string,
  ) {
    return this.chatService.openOrGetStudentThread(user.id, studentId);
  }

  @Post('me/trainers/:id/chat/thread')
  @Roles(UserRole.TRAINEE)
  @ApiOperation({ summary: 'Open or get chat thread with an active trainer' })
  @ApiResponse({ status: 201, description: 'Chat thread ready' })
  openTrainerThread(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) trainerId: string,
  ) {
    return this.chatService.openOrGetTrainerThread(user.id, trainerId);
  }

  @Get('chat/threads/:id/messages')
  @ApiOperation({ summary: 'List messages in a chat thread' })
  @ApiResponse({ status: 200, description: 'Paginated messages' })
  listMessages(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) threadId: string,
    @Query() query: CursorPaginationQueryDto,
  ) {
    return this.chatService.listMessages(user.id, threadId, query);
  }

  @Post('chat/threads/:id/messages')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Send a chat message' })
  @ApiResponse({ status: 201, description: 'Message created' })
  sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) threadId: string,
    @Body() dto: SendChatMessageDto,
  ) {
    return this.chatService.sendMessage(user.id, threadId, dto);
  }

  @Post('chat/threads/:id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark unread messages from the other participant as read' })
  @ApiResponse({ status: 200, description: 'Messages marked as read' })
  markRead(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) threadId: string,
  ) {
    return this.chatService.markThreadRead(user.id, threadId);
  }

  @Post('chat/threads/:threadId/messages/:messageId/report')
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  @ApiOperation({
    summary:
      'Report a message from the other participant in a chat thread (Apple Guideline 1.2, idempotent)',
  })
  @ApiResponse({
    status: 201,
    description: 'Report recorded',
    type: ReportChatMessageResponseDto,
  })
  @ApiResponse({
    status: 200,
    description: 'Already reported by this user',
    type: ReportChatMessageResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid reason or reporting own message' })
  @ApiResponse({ status: 404, description: 'Thread or message not found' })
  @ApiResponse({ status: 429, description: 'Too many reports (20/hour)' })
  async reportMessage(
    @CurrentUser() user: AuthUser,
    @Param('threadId', new ParseUUIDPipe()) threadId: string,
    @Param('messageId', new ParseUUIDPipe()) messageId: string,
    @Body() dto: ReportChatMessageDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.chatService.reportMessage(user.id, threadId, messageId, dto);
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.body;
  }
}
