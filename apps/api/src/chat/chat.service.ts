import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { Prisma } from '@prisma/client';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import type { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import type { EnvConfig } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import { EMAIL_PROVIDER, type EmailProvider } from '../email/email.types';
import { NotificationType } from '../notifications/push.types';
import { NotificationsService } from '../notifications/notifications.service';
import { RelationshipsService } from '../relationships/relationships.service';
import type { ReportChatMessageDto, SendChatMessageDto } from './dto/chat.dto';

interface MessageCursor {
  createdAt: string;
  id: string;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly supportEmail: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
    private readonly notificationsService: NotificationsService,
    @Inject(EMAIL_PROVIDER) private readonly emailProvider: EmailProvider,
    configService: ConfigService<EnvConfig, true>,
  ) {
    this.supportEmail = configService.get('SUPPORT_EMAIL', { infer: true });
  }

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

  async reportMessage(
    userId: string,
    threadId: string,
    messageId: string,
    dto: ReportChatMessageDto,
  ): Promise<{ created: boolean; body: { reported: true } }> {
    const thread = await this.requireThreadParticipant(userId, threadId);

    const reason = dto.reason.trim();
    if (!reason) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Report reason cannot be empty.',
      );
    }

    const message = await this.prisma.chatMessage.findFirst({
      where: {
        id: messageId,
        threadId: thread.id,
      },
      select: {
        id: true,
        threadId: true,
        senderId: true,
        body: true,
        createdAt: true,
      },
    });

    if (!message) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Chat message not found.',
      );
    }

    if (message.senderId === userId) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Cannot report your own message.',
      );
    }

    const existing = await this.prisma.chatMessageReport.findUnique({
      where: {
        messageId_reporterId: {
          messageId: message.id,
          reporterId: userId,
        },
      },
      select: { id: true },
    });

    if (existing) {
      return { created: false, body: { reported: true } };
    }

    let reportId: string;
    try {
      const created = await this.prisma.chatMessageReport.create({
        data: {
          threadId: thread.id,
          messageId: message.id,
          reporterId: userId,
          reason,
        },
        select: { id: true },
      });
      reportId = created.id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { created: false, body: { reported: true } };
      }
      throw error;
    }

    const subject = `[Denúncia Movy] Mensagem ${message.id.slice(0, 8)} no chat`;
    const text = [
      `Nova denúncia de mensagem no Movy`,
      ``,
      `Report ID: ${reportId}`,
      `Thread ID: ${thread.id}`,
      `Message ID: ${message.id}`,
      `Autor da mensagem: ${message.senderId}`,
      `Denunciante: ${userId}`,
      `Data da mensagem: ${message.createdAt.toISOString()}`,
      `Motivo: ${reason}`,
      ``,
      `Texto da mensagem:`,
      message.body,
    ].join('\n');

    const escapeHtml = (v: string) =>
      v
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');

    const html = `
      <p><strong>Nova denúncia de mensagem no Movy</strong></p>
      <ul>
        <li><strong>Report ID:</strong> <code>${escapeHtml(reportId)}</code></li>
        <li><strong>Thread ID:</strong> <code>${escapeHtml(thread.id)}</code></li>
        <li><strong>Message ID:</strong> <code>${escapeHtml(message.id)}</code></li>
        <li><strong>Autor da mensagem:</strong> <code>${escapeHtml(message.senderId)}</code></li>
        <li><strong>Denunciante:</strong> <code>${escapeHtml(userId)}</code></li>
        <li><strong>Motivo:</strong> ${escapeHtml(reason)}</li>
      </ul>
      <p><strong>Texto da mensagem:</strong></p>
      <blockquote>${escapeHtml(message.body)}</blockquote>
    `.trim();

    try {
      await this.emailProvider.send({
        to: this.supportEmail,
        subject,
        text,
        html,
      });
    } catch (error) {
      this.logger.error({
        event: 'chat.report.email_failed',
        reportId,
        messageId: message.id,
        error: error instanceof Error ? error.message : 'unknown',
      });
    }

    return { created: true, body: { reported: true } };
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
