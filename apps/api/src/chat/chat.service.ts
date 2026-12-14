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
import { mediaKind } from '../media/chat-media.util';
import { MediaService } from '../media/media.service';
import { NotificationType } from '../notifications/push.types';
import { NotificationsService } from '../notifications/notifications.service';
import { RelationshipsService } from '../relationships/relationships.service';
import type { ReportChatMessageDto, SendChatMessageDto } from './dto/chat.dto';

interface MessageCursor {
  createdAt: string;
  id: string;
}

const attachmentsInclude = {
  attachments: {
    orderBy: { position: 'asc' },
    include: { media: true },
  },
} satisfies Prisma.ChatMessageInclude;

type MessageWithAttachments = Prisma.ChatMessageGetPayload<{ include: typeof attachmentsInclude }>;

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly supportEmail: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
    private readonly notificationsService: NotificationsService,
    private readonly mediaService: MediaService,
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
            deletedAt: true,
            attachments: {
              where: { media: { status: 'ACTIVE' } },
              orderBy: { position: 'asc' },
              take: 1,
              select: { media: { select: { mimeType: true } } },
            },
          },
        },
        _count: {
          select: {
            messages: {
              where: {
                senderId: { not: userId },
                readAt: null,
                deletedAt: null,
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
              deletedAt: thread.messages[0].deletedAt?.toISOString() ?? null,
              attachmentKind:
                thread.messages[0].attachments[0] && !thread.messages[0].deletedAt
                  ? mediaKind(thread.messages[0].attachments[0].media.mimeType)
                  : null,
            }
          : null,
      })),
    };
  }

  async openOrGetStudentThread(trainerId: string, studentId: string) {
    await this.relationshipsService.assertOpenLink(trainerId, studentId);
    return this.openOrGetThread(trainerId, studentId);
  }

  async openOrGetTrainerThread(studentId: string, trainerId: string) {
    await this.relationshipsService.assertOpenLink(trainerId, studentId);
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
      include: attachmentsInclude,
    });

    return buildPaginatedResponse(
      rows.map((row) => this.serializeMessage(row)),
      limit,
      (last) => ({
        createdAt: last.createdAt,
        id: last.id,
      }),
    );
  }

  async sendMessage(userId: string, threadId: string, dto: SendChatMessageDto) {
    const thread = await this.requireThreadParticipant(userId, threadId);
    const body = dto.body?.trim() ?? '';
    const mediaIds = (dto.attachments ?? []).map(({ mediaId }) => mediaId);
    if ((!body && !mediaIds.length) || new Set(mediaIds).size !== mediaIds.length) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Send text or unique attachments.',
      );
    }

    const workoutSessionId = dto.workoutSessionId ?? null;
    if (workoutSessionId) {
      const session = await this.prisma.workoutSession.findFirst({
        where: {
          id: workoutSessionId,
          traineeId: thread.studentId,
        },
        select: { id: true },
      });
      if (!session) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'workoutSessionId must refer to a session of the student in this conversation.',
        );
      }
    }

    const message = await this.prisma.$transaction(async (tx) => {
      const senders = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM users WHERE id = ${userId}::uuid AND status = 'ACTIVE' FOR SHARE
      `;
      const openLinks = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM trainer_student_links
        WHERE trainer_id = ${thread.trainerId}::uuid AND student_id = ${thread.studentId}::uuid
          AND status <> 'ENDED'
        FOR SHARE
      `;
      if (!senders.length || !openLinks.length) {
        throw new AppException(
          HttpStatus.FORBIDDEN,
          ErrorCode.LINK_REVOKED,
          'Chat requires an open trainer-student link.',
        );
      }

      const media = await tx.mediaAsset.findMany({
        where: {
          id: { in: mediaIds },
          ownerId: userId,
          purpose: 'CHAT',
          status: 'ACTIVE',
          chatAttachment: null,
        },
        select: { mimeType: true },
      });
      if (
        media.length !== mediaIds.length ||
        (media.length > 1 && media.some((m) => mediaKind(m.mimeType) === 'AUDIO'))
      ) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Attachments must be unused chat media owned by the sender. Audio must be sent alone.',
        );
      }

      let created: MessageWithAttachments;
      try {
        created = await tx.chatMessage.create({
          data: {
            threadId: thread.id,
            senderId: userId,
            body,
            workoutSessionId,
            attachments: {
              create: mediaIds.map((mediaId, position) => ({ mediaId, position })),
            },
          },
          include: attachmentsInclude,
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'Attachment is already used.',
          );
        }
        throw error;
      }

      await tx.chatThread.update({
        where: { id: thread.id },
        data: { updatedAt: new Date() },
      });
      return created;
    });

    const recipientId = userId === thread.trainerId ? thread.studentId : thread.trainerId;
    const view = this.serializeMessage(message);
    const attachmentKind = view.attachments[0]?.kind;
    const attachmentPreview = attachmentKind
      ? { IMAGE: 'Mandou uma foto', VIDEO: 'Mandou um vídeo', AUDIO: 'Mandou um áudio' }[
          attachmentKind
        ]
      : '';
    await this.notificationsService.enqueue(recipientId, NotificationType.CHAT_MESSAGE_RECEIVED, {
      threadId: thread.id,
      messageId: message.id,
      senderId: userId,
      personalId: thread.trainerId,
      traineeId: thread.studentId,
      title: (await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name,
      message: body.slice(0, 120) || attachmentPreview,
    });

    return view;
  }

  async deleteMessage(userId: string, threadId: string, messageId: string) {
    await this.requireThreadParticipant(userId, threadId);
    const storageKeys = await this.prisma.$transaction(async (tx) => {
      const message = await tx.chatMessage.findFirst({
        where: { id: messageId, threadId, senderId: userId },
        include: attachmentsInclude,
      });
      if (!message) {
        throw new AppException(
          HttpStatus.NOT_FOUND,
          ErrorCode.NOT_FOUND,
          'Chat message not found.',
        );
      }
      if (!message.deletedAt && Date.now() - message.createdAt.getTime() > 24 * 60 * 60_000) {
        throw new AppException(
          HttpStatus.FORBIDDEN,
          ErrorCode.FORBIDDEN,
          'Message deletion window expired.',
        );
      }
      if (!message.deletedAt) {
        await tx.chatMessage.updateMany({
          where: { id: messageId, deletedAt: null },
          data: { deletedAt: new Date(), body: '' },
        });
        await tx.mediaAsset.updateMany({
          where: { chatAttachment: { messageId } },
          data: { status: 'DELETED' },
        });
      }
      return message.attachments.map(({ media }) => media.storageKey);
    });

    // Keep attachment rows so a retry can clean up an object if storage was unavailable.
    await this.mediaService.deleteStorageObjects(storageKeys, { strict: true });
    return { deleted: true as const };
  }

  private serializeMessage(row: MessageWithAttachments) {
    return {
      id: row.id,
      threadId: row.threadId,
      senderId: row.senderId,
      body: row.body,
      workoutSessionId: row.workoutSessionId,
      createdAt: row.createdAt.toISOString(),
      readAt: row.readAt?.toISOString() ?? null,
      deletedAt: row.deletedAt?.toISOString() ?? null,
      attachments: row.deletedAt
        ? []
        : row.attachments.flatMap(({ media }) => {
            if (media.status !== 'ACTIVE') return [];
            const { url, expiresAt } = this.mediaService.buildSignedAccess(media.id);
            return [
              {
                mediaId: media.id,
                kind: mediaKind(media.mimeType),
                mimeType: media.mimeType,
                byteSize: media.byteSize,
                durationSeconds: media.durationSeconds,
                width: media.width,
                height: media.height,
                thumbnailUrl: null,
                url,
                expiresAt,
              },
            ];
          }),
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
        deletedAt: null,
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
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Chat message not found.');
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
