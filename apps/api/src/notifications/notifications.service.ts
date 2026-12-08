import { HttpStatus, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { OutboxNotificationStatus, Prisma } from '@prisma/client';
import { AppException } from '../common/errors/app.exception';
import type { EnvConfig } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import type { UpsertDeviceTokenDto } from './dto/notifications.dto';
import { NotificationType, PUSH_PROVIDER, type PushProvider } from './push.types';

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly pollIntervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService<EnvConfig, true>,
    @Inject(PUSH_PROVIDER) private readonly pushProvider: PushProvider,
  ) {
    this.pollIntervalMs = configService.get('OUTBOX_POLL_INTERVAL_MS', { infer: true });
  }

  onModuleInit(): void {
    if (this.pollIntervalMs <= 0) {
      this.logger.log({ event: 'outbox.poller.disabled' });
      return;
    }
    this.timer = setInterval(() => {
      void this.processOutboxBatch();
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async upsertDeviceToken(userId: string, dto: UpsertDeviceTokenDto) {
    const token = dto.token.trim();
    const now = new Date();
    const row = await this.prisma.devicePushToken.upsert({
      where: {
        userId_token: {
          userId,
          token,
        },
      },
      create: {
        userId,
        token,
        platform: dto.platform,
        appVersion: dto.appVersion?.trim() || null,
        lastSeenAt: now,
      },
      update: {
        platform: dto.platform,
        appVersion: dto.appVersion?.trim() || null,
        lastSeenAt: now,
        revokedAt: null,
      },
      select: {
        id: true,
        platform: true,
        appVersion: true,
        lastSeenAt: true,
        createdAt: true,
      },
    });

    return {
      id: row.id,
      platform: row.platform,
      appVersion: row.appVersion,
      lastSeenAt: row.lastSeenAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }

  async revokeDeviceToken(userId: string, tokenId: string) {
    const existing = await this.prisma.devicePushToken.findFirst({
      where: { id: tokenId, userId },
      select: { id: true, revokedAt: true },
    });
    if (!existing) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Device token not found.');
    }
    if (existing.revokedAt === null) {
      await this.prisma.devicePushToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });
    }
    return { revoked: true };
  }

  async enqueue(
    userId: string,
    type: NotificationType,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.outboxNotification.create({
      data: {
        userId,
        type,
        payload: payload as Prisma.InputJsonValue,
        status: OutboxNotificationStatus.PENDING,
      },
    });
  }

  async processOutboxBatch(limit = 20): Promise<number> {
    if (this.processing) return 0;
    this.processing = true;
    try {
      const pending = await this.prisma.outboxNotification.findMany({
        where: { status: OutboxNotificationStatus.PENDING },
        orderBy: { createdAt: 'asc' },
        take: limit,
      });

      for (const item of pending) {
        await this.deliverOutboxItem(item.id, item.userId, item.type, item.payload);
      }
      return pending.length;
    } finally {
      this.processing = false;
    }
  }

  private async deliverOutboxItem(
    id: string,
    userId: string,
    type: string,
    payload: Prisma.JsonValue,
  ): Promise<void> {
    const tokens = await this.prisma.devicePushToken.findMany({
      where: { userId, revokedAt: null },
      select: { token: true },
    });

    const title =
      type === NotificationType.WORKOUT_SESSION_COMPLETED
        ? 'Treino concluído'
        : type === NotificationType.ROUTINE_ASSIGNED_OR_ACTIVATED
          ? 'Novo plano disponível'
          : type === NotificationType.CHAT_MESSAGE_RECEIVED
            ? 'Nova mensagem'
            : 'Movy';
    const body =
      typeof payload === 'object' &&
      payload !== null &&
      'message' in payload &&
      typeof (payload as { message?: unknown }).message === 'string'
        ? (payload as { message: string }).message
        : 'Você tem uma atualização no Movy.';

    try {
      for (const row of tokens) {
        await this.pushProvider.send({
          token: row.token,
          title,
          body,
          data: { type, outboxId: id },
        });
      }
      await this.prisma.outboxNotification.update({
        where: { id },
        data: {
          status: OutboxNotificationStatus.SENT,
          sentAt: new Date(),
          error: null,
        },
      });
    } catch (error) {
      await this.prisma.outboxNotification.update({
        where: { id },
        data: {
          status: OutboxNotificationStatus.FAILED,
          error: error instanceof Error ? error.message.slice(0, 500) : 'push_failed',
        },
      });
    }
  }
}
