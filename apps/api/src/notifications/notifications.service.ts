import { HttpStatus, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { OutboxNotificationStatus, Prisma } from '@prisma/client';
import { AppException } from '../common/errors/app.exception';
import type { EnvConfig } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import type { NotificationPreferencesDto, UpsertDeviceTokenDto } from './dto/notifications.dto';
import { parseWebSubscription } from './native-push.provider';
import { defaultPreferences, presentNotification } from './notification-presentation';
import { NotificationType, PUSH_PROVIDER, PushDeliveryError, type PushProvider } from './push.types';

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly pollIntervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private processing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService<EnvConfig, true>,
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
      void this.runWorker().catch(() => this.logger.error({ event: 'outbox.worker_failed' }));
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
    let token = dto.token.trim();
    if (dto.platform === 'WEB') {
      try {
        token = JSON.stringify(parseWebSubscription(token));
      } catch {
        throw new AppException(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_ERROR, 'Invalid Web Push subscription.');
      }
    }
    if (token.length < 8 || token.length > 1024) {
      throw new AppException(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_ERROR, 'Invalid device token length.');
    }
    const now = new Date();
    const row = await this.prisma.$transaction(async (tx) => {
      // Serialize ownership changes when the same device signs into another account.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${token}, 0))`;
      const active = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM users WHERE id = ${userId}::uuid AND status = 'ACTIVE' FOR SHARE
      `;
      if (!active.length) throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'Account unavailable.');
      await tx.devicePushToken.updateMany({
        where: { token, userId: { not: userId }, revokedAt: null },
        data: { revokedAt: now },
      });
      return tx.devicePushToken.upsert({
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

  authorizeWorker(header?: string) {
    const secret = this.configService.get('CRON_SECRET', { infer: true });
    if (!secret || !header) return false;
    const hash = (value: string) => createHash('sha256').update(value).digest();
    return timingSafeEqual(hash(header), hash(`Bearer ${secret}`));
  }

  async runWorker() {
    await this.scheduleDueNotifications();
    return this.processOutboxBatch();
  }

  async getPreferences(userId: string) {
    const row = await this.prisma.notificationPreference.findUnique({ where: { userId } });
    if (!row) return defaultPreferences;
    const { chat, treino, aula, sessao, parado, conta } = row;
    return { chat, treino, aula, sessao, parado, conta };
  }

  async updatePreferences(userId: string, dto: NotificationPreferencesDto) {
    await this.prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...dto },
      update: dto,
    });
    return this.getPreferences(userId);
  }

  async enqueue(
    userId: string,
    type: NotificationType,
    payload: Record<string, unknown>,
    eventKey?: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    if (payload.senderId === userId) return;
    await tx.outboxNotification.createMany({
      data: [{ userId, type, eventKey, payload: payload as Prisma.InputJsonValue }],
      skipDuplicates: true,
    });
  }

  async processOutboxBatch(limit = 20): Promise<number> {
    if (this.processing) return 0;
    this.processing = true;
    try {
      const pending = await this.prisma.$queryRaw<{ id: string }[]>`
        UPDATE outbox_notifications
        SET lease_until = NOW() + INTERVAL '5 minutes'
        WHERE id IN (
          SELECT id FROM outbox_notifications
          WHERE status = 'PENDING' AND available_at <= NOW()
            AND (lease_until IS NULL OR lease_until < NOW())
          ORDER BY available_at, created_at LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id
      `;
      await Promise.all(pending.map(({ id }) => this.deliverOutboxItem(id)));
      return pending.length;
    } finally {
      this.processing = false;
    }
  }

  private async deliverOutboxItem(id: string): Promise<void> {
    const item = await this.prisma.outboxNotification.findUnique({ where: { id } });
    if (!item) return;
    const { userId, type } = item;
    const payload = (item.payload ?? {}) as Record<string, unknown>;
    const presentation = presentNotification(type, payload);
    const preferences = await this.getPreferences(userId);
    if (!presentation || !preferences[presentation.topic]) {
      await this.finishItem(id, false);
      return;
    }
    if (type === NotificationType.CLASS_REMINDER) {
      const current = typeof payload.classId === 'string'
        ? await this.prisma.inPersonClass.findUnique({ where: { id: payload.classId } })
        : null;
      if (!current || current.status !== 'SCHEDULED' || current.startsAt <= new Date()
        || current.startsAt.toISOString() !== payload.startsAt
        || current.studentId !== payload.classStudentId || current.location !== payload.classLocation) {
        await this.finishItem(id, false);
        return;
      }
    }
    const tokens = await this.prisma.devicePushToken.findMany({
      where: {
        userId,
        revokedAt: null,
        user: { status: 'ACTIVE' },
        ...(item.attempts ? { id: { in: item.retryTokenIds } } : {}),
      },
      select: { id: true, token: true, platform: true },
    });

    if (type === NotificationType.CHAT_MESSAGE_RECEIVED && typeof payload.messageId === 'string') {
      const message = await this.prisma.chatMessage.findUnique({
        where: { id: payload.messageId }, select: { deletedAt: true },
      });
      if (!message || message.deletedAt) {
        await this.finishItem(id, false);
        return;
      }
    }
    if (type === NotificationType.CHAT_MESSAGE_RECEIVED && presentation.data.threadId && !payload.title) {
      const thread = await this.prisma.chatThread.findUnique({
        where: { id: presentation.data.threadId },
        include: { trainer: { select: { name: true } }, student: { select: { name: true } } },
      });
      if (thread) {
        presentation.title = userId === thread.studentId ? thread.trainer.name : thread.student.name;
        presentation.data.personalId = thread.trainerId;
        presentation.url = `/mensagens?aluno=${thread.studentId}`;
      }
    }
    const badge = type === NotificationType.CHAT_MESSAGE_RECEIVED
      ? await this.prisma.chatMessage.count({
          where: { readAt: null, deletedAt: null, senderId: { not: userId }, thread: { OR: [{ trainerId: userId }, { studentId: userId }] } },
        })
      : undefined;
    const failures = await Promise.all(tokens.map(async ({ id: tokenId, ...token }) => {
      try {
        await this.pushProvider.send({ ...token, ...presentation, badge });
        return null;
      } catch (error) {
        if (error instanceof PushDeliveryError && error.invalidToken) {
          await this.prisma.devicePushToken.deleteMany({ where: { id: tokenId, token: token.token } });
          return null;
        }
        return {
          tokenId,
          retryable: !(error instanceof PushDeliveryError) || error.status === 429 || error.status >= 500,
        };
      }
    }));
    const retryTokenIds = failures.flatMap((failure) => failure?.retryable ? [failure.tokenId] : []);
    if (retryTokenIds.length && item.attempts === 0) {
      await this.prisma.outboxNotification.updateMany({
        where: { id },
        data: { attempts: 1, retryTokenIds, leaseUntil: null, availableAt: new Date(Date.now() + 60_000) },
      });
      return;
    }
    await this.finishItem(id, failures.some(Boolean));
  }

  private async finishItem(id: string, failed: boolean) {
    await this.prisma.outboxNotification.updateMany({
      where: { id },
      data: {
        status: failed ? OutboxNotificationStatus.FAILED : OutboxNotificationStatus.SENT,
        sentAt: failed ? null : new Date(),
        leaseUntil: null,
        error: failed ? 'push_failed' : null,
      },
    });
  }

  async scheduleDueNotifications() {
    const now = new Date();
    const upcoming = await this.prisma.inPersonClass.findMany({
      where: {
        status: 'SCHEDULED',
        startsAt: { gt: now, lte: new Date(now.getTime() + 3_600_000) },
        trainer: { status: 'ACTIVE' },
        student: { status: 'ACTIVE' },
      },
      include: { trainer: { select: { name: true } }, student: { select: { name: true } } },
    });
    for (const item of upcoming) {
      const startsAt = item.startsAt.toISOString();
      for (const [id, name] of [[item.studentId, item.trainer.name], [item.trainerId, item.student.name]]) {
        await this.enqueue(id, NotificationType.CLASS_REMINDER, {
          classId: item.id, startsAt, classStudentId: item.studentId, classLocation: item.location,
          message: `Com ${name}${item.location ? ` · ${item.location}` : ''}`,
        }, `class-reminder:${id}:${createHash('sha256').update(
          JSON.stringify([item.id, startsAt, item.studentId, item.location]),
        ).digest('hex')}`);
      }
    }

    const today = await this.prisma.$queryRaw<{ userId: string; workoutId: string; name: string; day: string }[]>`
      SELECT u.id AS "userId", w.id AS "workoutId", w.name, w.scheduled_date::text AS day
      FROM workouts w
      JOIN routines r ON r.id = w.routine_id AND r.kind = 'ASSIGNED' AND r.status = 'ACTIVE'
      JOIN users u ON u.id = r.trainee_id AND u.status = 'ACTIVE'
      LEFT JOIN pg_timezone_names z ON z.name = u.timezone
      CROSS JOIN LATERAL (SELECT NOW() AT TIME ZONE COALESCE(z.name, 'America/Sao_Paulo') AS local_now) t
      WHERE w.scheduled_date BETWEEN CURRENT_DATE - 1 AND CURRENT_DATE + 1
        AND w.scheduled_date = t.local_now::date
        AND t.local_now::time >= TIME '07:00'
        AND (r.author_id = u.id OR EXISTS (
          SELECT 1 FROM trainer_student_links l
          WHERE l.trainer_id = r.author_id AND l.student_id = u.id AND l.status <> 'ENDED'
        ))
        AND NOT EXISTS (
          SELECT 1 FROM workout_completions c WHERE c.workout_id = w.id AND c.trainee_id = u.id
            AND c.completed_on = w.scheduled_date
        )
        AND NOT EXISTS (
          SELECT 1 FROM workout_sessions s WHERE s.workout_id = w.id AND s.trainee_id = u.id
            AND (s.started_at AT TIME ZONE COALESCE(z.name, 'America/Sao_Paulo'))::date = w.scheduled_date
        )
    `;
    for (const workout of today) {
      await this.enqueue(workout.userId, NotificationType.WORKOUT_TODAY, {
        workoutId: workout.workoutId, message: `Hoje tem ${workout.name}`,
      }, `workout-today:${workout.workoutId}:${workout.day}`);
    }

    const inactive = await this.prisma.$queryRaw<{ trainerId: string; traineeId: string; name: string; since: Date }[]>`
      SELECT l.trainer_id AS "trainerId", l.student_id AS "traineeId", COALESCE(l.student_name, u.name) AS name,
        GREATEST(l.accepted_at, last_session.finished_at) AS since
      FROM trainer_student_links l
      JOIN users u ON u.id = l.student_id AND u.status = 'ACTIVE'
      JOIN notification_preferences p ON p.user_id = l.trainer_id AND p.parado
      LEFT JOIN LATERAL (
        SELECT MAX(s.finished_at) AS finished_at FROM workout_sessions s
        WHERE s.trainee_id = l.student_id
          AND NOT EXISTS (SELECT 1 FROM session_runs sr WHERE sr.session_id = s.id AND sr.source = 'STRAVA')
      ) last_session ON TRUE
      WHERE l.status = 'ACTIVE'
        AND GREATEST(l.accepted_at, last_session.finished_at) <= NOW() - INTERVAL '7 days'
    `;
    for (const student of inactive) {
      const elapsed = Math.floor((now.getTime() - student.since.getTime()) / 86_400_000);
      await this.enqueue(student.trainerId, NotificationType.INACTIVE_STUDENT, {
        traineeId: student.traineeId, title: `${student.name} está há ${elapsed} dias sem treinar`,
        message: 'Mande uma mensagem',
      }, `inactive:${student.trainerId}:${student.traineeId}:${student.since.toISOString()}`);
    }
  }
}
