import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import type { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import { PrismaService } from '../database/prisma.service';
import { NotificationType } from '../notifications/push.types';
import { NotificationsService } from '../notifications/notifications.service';
import { RelationshipsService } from '../relationships/relationships.service';
import type { SendChatMessageDto } from './dto/chat.dto';

interface MessageCursor {
  createdAt: string;
  id: string;
}

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async listMyThreads(userId: string) {
    const threads = await this.prisma.chatThread.findMany({
      where: {
        OR: [{ trainerId: userId }, { studentId: userId }],
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        trainerId: true,
        studentId: true,
        createdAt: true,
        updatedAt: true,
        trainer: { select: { id: true, name: true } },
        student: { select: { id: true, name: true } },
        messages: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: {
            id: true,
            body: true,
            senderId: true,
            createdAt: true,
          },
        },
        _count: {
          select: {
            messages: {
              where: {
                senderId: { not: userId },
                readAt: null,
              },
            },
          },
        },
      },
    });

    return {
      items: threads.map((thread) => ({
        id: thread.id,
        trainerId: thread.trainerId,
        studentId: thread.studentId,
        trainer: thread.trainer,
        student: thread.student,
        createdAt: thread.createdAt.toISOString(),
        updatedAt: thread.updatedAt.toISOString(),
        unreadCount: thread._count.messages,
        lastMessage: thread.messages[0]
          ? {
              id: thread.messages[0].id,
              body: thread.messages[0].body,
              senderId: thread.messages[0].senderId,
              createdAt: thread.messages[0].createdAt.toISOString(),
            }
          : null,
      })),
    };
  }

  async openOrGetStudentThread(trainerId: string, studentId: string) {
    await this.relationshipsService.assertActiveLink(trainerId, studentId);
    return this.openOrGetThread(trainerId, studentId);
  }

  async openOrGetTrainerThread(studentId: string, trainerId: string) {
    await this.relationshipsService.assertActiveLink(trainerId, studentId);
    return this.openOrGetThread(trainerId, studentId);
  }

  async listMessages(userId: string, threadId: string, query: CursorPaginationQueryDto) {
    const thread = await this.requireThreadParticipant(userId, threadId);
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<MessageCursor>(query.cursor) : null;

    const rows = await this.prisma.chatMessage.findMany({
      where: {
        threadId: thread.id,
        ...(decoded
          ? {
              OR: [
                { createdAt: { lt: new Date(decoded.createdAt) } },
                {
                  createdAt: new Date(decoded.createdAt),
                  id: { lt: decoded.id },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        threadId: true,
        senderId: true,
        body: true,
        createdAt: true,
        readAt: true,
      },
    });

    return buildPaginatedResponse(
      rows.map((row) => ({
        id: row.id,
        threadId: row.threadId,
        senderId: row.senderId,
        body: row.body,
        createdAt: row.createdAt.toISOString(),
        readAt: row.readAt ? row.readAt.toISOString() : null,
      })),
      limit,
      (last) => ({
        createdAt: last.createdAt,
        id: last.id,
      }),
    );
  }

  async sendMessage(userId: string, threadId: string, dto: SendChatMessageDto) {
    const thread = await this.requireThreadParticipant(userId, threadId);
    const active = await this.relationshipsService.hasActiveLink(thread.trainerId, thread.studentId);
    if (!active) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.LINK_REVOKED,
        'Chat requires an active trainer-student link.',
      );
    }

    const body = dto.body.trim();
    if (!body) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Message body cannot be empty.',
      );
    }

    const message = await this.prisma.$transaction(async (tx) => {
      const created = await tx.chatMessage.create({
        data: {
          threadId: thread.id,
          senderId: userId,
          body,
        },
        select: {
          id: true,
          threadId: true,
          senderId: true,
          body: true,
          createdAt: true,
          readAt: true,
        },
      });
      await tx.chatThread.update({
        where: { id: thread.id },
        data: { updatedAt: new Date() },
      });
      return created;
    });

    const recipientId = userId === thread.trainerId ? thread.studentId : thread.trainerId;
    await this.notificationsService.enqueue(recipientId, NotificationType.CHAT_MESSAGE_RECEIVED, {
      threadId: thread.id,
      messageId: message.id,
      message: body.slice(0, 120),
    });

    return {
      id: message.id,
      threadId: message.threadId,
      senderId: message.senderId,
      body: message.body,
      createdAt: message.createdAt.toISOString(),
      readAt: message.readAt ? message.readAt.toISOString() : null,
    };
  }

  async markThreadRead(userId: string, threadId: string) {
    await this.requireThreadParticipant(userId, threadId);
    const now = new Date();
    const result = await this.prisma.chatMessage.updateMany({
      where: {
        threadId,
        senderId: { not: userId },
        readAt: null,
      },
      data: { readAt: now },
    });

    return {
      threadId,
      marked: result.count,
      readAt: now.toISOString(),
    };
  }

  private async openOrGetThread(trainerId: string, studentId: string) {
    const thread = await this.prisma.chatThread.upsert({
      where: {
        trainerId_studentId: {
          trainerId,
          studentId,
        },
      },
      create: {
        trainerId,
        studentId,
      },
      update: {},
      select: {
        id: true,
        trainerId: true,
        studentId: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return {
      id: thread.id,
      trainerId: thread.trainerId,
      studentId: thread.studentId,
      createdAt: thread.createdAt.toISOString(),
      updatedAt: thread.updatedAt.toISOString(),
    };
  }

  private async requireThreadParticipant(userId: string, threadId: string) {
    const thread = await this.prisma.chatThread.findUnique({
      where: { id: threadId },
      select: { id: true, trainerId: true, studentId: true },
    });
    if (!thread || (thread.trainerId !== userId && thread.studentId !== userId)) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Chat thread not found.');
    }
    return thread;
  }
}
