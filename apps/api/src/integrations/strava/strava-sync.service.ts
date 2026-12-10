import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationType } from '../../notifications/push.types';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AppException } from '../../common/errors/app.exception';
import type { EnvConfig } from '../../config/env.schema';
import { PrismaService } from '../../database/prisma.service';
import { RunMatchingService } from '../../runs/run-matching.service';
import { RunsService } from '../../runs/runs.service';
import {
  StravaApiClient,
  StravaApiError,
  StravaRateLimitError,
  type StravaActivitySummary,
} from './strava-api.client';
import { StravaOauthService } from './strava-oauth.service';
import {
  bestPaceFromSplits,
  normalizeSplitsMetric,
  splitsToRunSegments,
} from './strava-splits.util';

const RUN_SPORTS = new Set(['Run', 'TrailRun', 'VirtualRun']);
const QUOTA_ID = '00000000-0000-0000-0000-000000000001';
const BACKOFF_MS = [60_000, 300_000, 1_800_000];

@Injectable()
export class StravaSyncService {
  private readonly logger = new Logger(StravaSyncService.name);
  private readonly requestsPerTick: number;
  private readonly reserveRatio = 0.25;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly oauth: StravaOauthService,
    private readonly api: StravaApiClient,
    private readonly matching: RunMatchingService,
    private readonly runs: RunsService,
    config: ConfigService<EnvConfig, true>,
  ) {
    this.requestsPerTick = config.get('STRAVA_BACKFILL_REQUESTS_PER_TICK', { infer: true });
  }

  async processBatch(maxJobs = 10): Promise<{ processed: number; remaining: number }> {
    await this.requeueStaleLocks();

    let processed = 0;
    for (let i = 0; i < maxJobs; i++) {
      const job = await this.claimNextJob();
      if (!job) break;
      await this.processJob(job);
      processed += 1;
    }

    const remaining = await this.prisma.syncJob.count({
      where: { status: 'PENDING', runAfter: { lte: new Date() } },
    });
    return { processed, remaining };
  }

  private async requeueStaleLocks(): Promise<void> {
    const cutoff = new Date(Date.now() - 5 * 60_000);
    await this.prisma.syncJob.updateMany({
      where: { status: 'RUNNING', lockedAt: { lt: cutoff } },
      data: { status: 'PENDING', lockedAt: null },
    });
  }

  private async claimNextJob() {
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        type: string;
        user_id: string;
        payload: Prisma.JsonValue;
        attempts: number;
      }>
    >`
      UPDATE sync_jobs
      SET status = 'RUNNING', locked_at = NOW(), updated_at = NOW()
      WHERE id = (
        SELECT id FROM sync_jobs
        WHERE status = 'PENDING' AND run_after <= NOW()
        ORDER BY run_after
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, type, user_id, payload, attempts
    `;
    return rows[0] ?? null;
  }

  private async processJob(job: {
    id: string;
    type: string;
    user_id: string;
    payload: Prisma.JsonValue;
    attempts: number;
  }): Promise<void> {
    try {
      switch (job.type) {
        case 'BACKFILL_ACTIVITIES':
          await this.handleBackfill(job.user_id, job.payload as { from?: number; page?: number });
          break;
        case 'IMPORT_ACTIVITY':
          await this.handleImport(
            job.user_id,
            (job.payload as { activityId: string }).activityId,
          );
          break;
        case 'DELETE_ACTIVITY':
          await this.handleDelete(
            job.user_id,
            (job.payload as { activityId: string }).activityId,
          );
          break;
        case 'REVOKE_CONNECTION':
          await this.handleRevoke(job.user_id);
          break;
        case 'REFRESH_TOKEN':
          await this.oauth.getValidAccessToken(job.user_id);
          break;
        default:
          this.logger.warn({ event: 'strava.job.unknown_type', type: job.type });
      }

      await this.prisma.syncJob.update({
        where: { id: job.id },
        data: { status: 'DONE', lockedAt: null, lastError: null },
      });
    } catch (error) {
      if (error instanceof StravaRateLimitError) {
        await this.prisma.syncJob.update({
          where: { id: job.id },
          data: {
            status: 'PENDING',
            lockedAt: null,
            runAfter: new Date(Date.now() + error.retryAfterSeconds * 1000),
            lastError: 'rate_limited',
          },
        });
        return;
      }

      const attempts = job.attempts + 1;
      const dead = attempts >= 3;
      await this.prisma.syncJob.update({
        where: { id: job.id },
        data: {
          status: dead ? 'DEAD' : 'FAILED',
          attempts,
          lockedAt: null,
          lastError: error instanceof Error ? error.message.slice(0, 500) : 'unknown',
          runAfter: dead
            ? undefined
            : new Date(Date.now() + (BACKOFF_MS[attempts - 1] ?? 1_800_000)),
        },
      });

      if (!dead) {
        await this.prisma.syncJob.update({
          where: { id: job.id },
          data: { status: 'PENDING' },
        });
      }

      this.logger.error({
        event: 'strava.job.failed',
        jobId: job.id,
        type: job.type,
        attempts,
        error: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  private async ensureQuotaBudget(): Promise<void> {
    const quota = await this.prisma.stravaApiQuota.findUnique({ where: { id: QUOTA_ID } });
    if (!quota) return;
    const reserved = Math.ceil(quota.shortLimit * this.reserveRatio);
    if (quota.shortUsed >= quota.shortLimit - reserved) {
      throw new StravaRateLimitError('quota reserve exhausted', 60);
    }
  }

  private async persistQuotaFromClient(): Promise<void> {
    const snap = this.api.getLastQuota();
    if (!snap) return;
    const now = new Date();
    await this.prisma.stravaApiQuota.upsert({
      where: { id: QUOTA_ID },
      create: {
        id: QUOTA_ID,
        shortResetAt: now,
        dailyResetAt: now,
        shortUsed: snap.shortUsed,
        shortLimit: snap.shortLimit,
        dailyUsed: snap.dailyUsed,
        dailyLimit: snap.dailyLimit,
        readShortUsed: snap.readShortUsed,
        readDailyUsed: snap.readDailyUsed,
      },
      update: {
        shortUsed: snap.shortUsed,
        shortLimit: snap.shortLimit,
        dailyUsed: snap.dailyUsed,
        dailyLimit: snap.dailyLimit,
        readShortUsed: snap.readShortUsed,
        readDailyUsed: snap.readDailyUsed,
      },
    });
  }

  private async handleBackfill(
    userId: string,
    payload: { from?: number; page?: number },
  ): Promise<void> {
    await this.ensureQuotaBudget();
    const access = await this.oauth.getValidAccessToken(userId);
    let page = payload.page ?? 1;
    let requests = 0;
    const after = payload.from ?? Math.floor((Date.now() - 90 * 86_400_000) / 1000);

    while (requests < this.requestsPerTick) {
      const items = await this.api.listActivities(access, {
        after,
        page,
        perPage: 100,
      });
      await this.persistQuotaFromClient();
      requests += 1;

      if (items.length === 0) {
        await this.prisma.stravaConnection.update({
          where: { userId },
          data: { lastSyncAt: new Date(), lastSyncError: null },
        });
        return;
      }

      for (const item of items) {
        if (!RUN_SPORTS.has(item.sport_type) || item.manual) continue;
        await this.prisma.syncJob.create({
          data: {
            type: 'IMPORT_ACTIVITY',
            userId,
            payload: { activityId: String(item.id) },
          },
        });
      }

      if (items.length < 100) {
        await this.prisma.stravaConnection.update({
          where: { userId },
          data: { lastSyncAt: new Date(), lastSyncError: null },
        });
        return;
      }

      page += 1;
    }

    // Resume later
    await this.prisma.syncJob.create({
      data: {
        type: 'BACKFILL_ACTIVITIES',
        userId,
        payload: { from: after, page },
      },
    });
  }

  async handleImport(userId: string, activityId: string): Promise<void> {
    await this.ensureQuotaBudget();
    const conn = await this.prisma.stravaConnection.findUnique({ where: { userId } });
    if (!conn || conn.revokedAt) return;

    const access = await this.oauth.getValidAccessToken(userId);
    let activity: StravaActivitySummary;
    try {
      activity = await this.api.getActivity(access, activityId);
    } catch (error) {
      if (error instanceof StravaApiError && error.status === 404) return;
      throw error;
    }
    await this.persistQuotaFromClient();

    if (!RUN_SPORTS.has(activity.sport_type) || activity.manual) {
      await this.upsertExternalActivity(userId, conn.id, activity, 'IGNORED');
      return;
    }

    const external = await this.upsertExternalActivity(userId, conn.id, activity, 'UNMATCHED');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const timezone = user?.timezone || 'America/Sao_Paulo';
    const decision = await this.matching.matchActivity(external, timezone);

    if (decision.result === 'MATCHED' && decision.top) {
      const workout = await this.prisma.workout.findUnique({
        where: { id: decision.top.workoutId },
        include: { routine: true },
      });
      if (!workout) return;

      const splits = normalizeSplitsMetric(
        activity.splits_metric as never,
      );
      const startedAt = new Date(activity.start_date);
      const finishedAt = new Date(startedAt.getTime() + activity.elapsed_time * 1000);
      const avgPace =
        activity.distance > 0
          ? Math.round((activity.moving_time / activity.distance) * 1000)
          : null;

      const session = await this.runs.createFromExternalActivity({
        traineeId: userId,
        workoutId: workout.id,
        routineId: workout.routineId,
        routineRevision: workout.routine.revision,
        workoutNameSnapshot: workout.name,
        startedAt,
        finishedAt,
        externalActivityId: external.id,
        distanceMeters: Math.round(activity.distance),
        movingSeconds: activity.moving_time,
        elapsedSeconds: activity.elapsed_time,
        avgPaceSecPerKm: avgPace,
        bestPaceSecPerKm: bestPaceFromSplits(splits),
        avgHeartRate: activity.average_heartrate ? Math.round(activity.average_heartrate) : null,
        maxHeartRate: activity.max_heartrate ? Math.round(activity.max_heartrate) : null,
        elevationGainM: activity.total_elevation_gain
          ? Math.round(activity.total_elevation_gain)
          : null,
        calories: activity.calories ? Math.round(activity.calories) : null,
        segments: splitsToRunSegments(splits),
      });

      await this.prisma.externalActivity.update({
        where: { id: external.id },
        data: {
          matchStatus: 'MATCHED',
          matchConfidence: decision.confidence,
          matchedSessionId: session.id,
        },
      });
      await this.notifications.enqueue(workout.routine.authorId, NotificationType.RUN_SESSION_COMPLETED, {
        senderId: userId, traineeId: userId, sessionId: session.id,
        message: 'O aluno concluiu o treino de corrida.',
      }, `strava-matched:${external.id}`);
    } else {
      await this.prisma.externalActivity.update({
        where: { id: external.id },
        data: {
          matchStatus: decision.result === 'SUGGESTED' ? 'SUGGESTED' : 'UNMATCHED',
          matchConfidence: decision.confidence,
        },
      });
      await this.notifications.enqueue(userId, NotificationType.STRAVA_REVIEW, {
        activityId: external.id, message: 'Confira a atividade importada.',
      }, `strava-review:${external.id}`);
    }

    await this.prisma.stravaConnection.update({
      where: { userId },
      data: { lastWebhookAt: new Date() },
    });
  }

  private async upsertExternalActivity(
    userId: string,
    connectionId: string,
    activity: StravaActivitySummary,
    matchStatus: 'UNMATCHED' | 'IGNORED',
  ) {
    const splits = normalizeSplitsMetric(activity.splits_metric as never);
    const data = {
      sportType: activity.sport_type,
      name: (activity.name || 'Activity').slice(0, 255),
      startedAt: new Date(activity.start_date),
      elapsedSeconds: activity.elapsed_time,
      movingSeconds: activity.moving_time,
      distanceMeters: Math.round(activity.distance),
      elevationGainM: activity.total_elevation_gain
        ? Math.round(activity.total_elevation_gain)
        : null,
      avgSpeedMps: activity.average_speed ?? null,
      maxSpeedMps: activity.max_speed ?? null,
      avgHeartRate: activity.average_heartrate ? Math.round(activity.average_heartrate) : null,
      maxHeartRate: activity.max_heartrate ? Math.round(activity.max_heartrate) : null,
      avgCadence: activity.average_cadence ? Math.round(activity.average_cadence) : null,
      calories: activity.calories ? Math.round(activity.calories) : null,
      isManual: Boolean(activity.manual),
      visibility: activity.visibility ?? null,
      splits: splits as unknown as Prisma.InputJsonValue,
      status: 'ACTIVE' as const,
      matchStatus,
      connectionId,
      fetchedAt: new Date(),
    };

    return this.prisma.externalActivity.upsert({
      where: {
        userId_provider_providerActivityId: {
          userId,
          provider: 'STRAVA',
          providerActivityId: String(activity.id),
        },
      },
      create: {
        id: randomUUID(),
        userId,
        provider: 'STRAVA',
        providerActivityId: String(activity.id),
        ...data,
      },
      update: data,
    });
  }

  private async handleDelete(userId: string, activityId: string): Promise<void> {
    const activity = await this.prisma.externalActivity.findUnique({
      where: {
        userId_provider_providerActivityId: {
          userId,
          provider: 'STRAVA',
          providerActivityId: activityId,
        },
      },
      include: { sessionRun: true },
    });
    if (!activity) return;

    await this.prisma.$transaction(async (tx) => {
      if (activity.sessionRun) {
        await tx.sessionRunSegment.deleteMany({
          where: { sessionRunId: activity.sessionRun.id },
        });
        await tx.sessionRun.delete({ where: { id: activity.sessionRun.id } });
        await tx.workoutSession.update({
          where: { id: activity.sessionRun.sessionId },
          data: { runDataRemovedAt: new Date() },
        });
      }
      await tx.externalActivity.update({
        where: { id: activity.id },
        data: {
          status: 'DELETED',
          matchedSessionId: null,
          matchStatus: 'UNMATCHED',
          splits: [],
        },
      });
    });
  }

  async handleRevoke(userId: string): Promise<void> {
    const activities = await this.prisma.externalActivity.findMany({
      where: { userId, provider: 'STRAVA' },
      include: { sessionRun: true },
    });

    await this.prisma.$transaction(async (tx) => {
      for (const activity of activities) {
        if (activity.sessionRun?.source === 'STRAVA') {
          await tx.sessionRunSegment.deleteMany({
            where: { sessionRunId: activity.sessionRun.id },
          });
          const sessionId = activity.sessionRun.sessionId;
          await tx.sessionRun.delete({ where: { id: activity.sessionRun.id } });
          await tx.workoutSession.update({
            where: { id: sessionId },
            data: { runDataRemovedAt: new Date() },
          });
        }
      }
      await tx.externalActivity.deleteMany({ where: { userId, provider: 'STRAVA' } });
      await tx.stravaWebhookEvent.updateMany({
        where: {
          ownerId: {
            in: (
              await tx.stravaConnection.findMany({
                where: { userId },
                select: { athleteId: true },
              })
            ).map((c) => c.athleteId.toString()),
          },
        },
        data: { payload: {} },
      });
      await tx.stravaConnection.updateMany({
        where: { userId },
        data: { revokedAt: new Date() },
      });
    });

    this.logger.log({ event: 'strava.purged', userId });
  }

  async enqueueManualSync(userId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Serialize enqueues against each other and against reconnects for this connection.
      await tx.$queryRaw`SELECT id FROM strava_connections WHERE user_id = ${userId}::uuid FOR UPDATE`;
      const conn = await tx.stravaConnection.findUnique({ where: { userId } });
      if (!conn || conn.revokedAt) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.STRAVA_NOT_CONNECTED,
          'Strava is not connected.',
        );
      }

      const now = Date.now();
      const cooldownMs = 60 * 60_000;
      const recent = await tx.syncJob.findFirst({
        where: {
          userId,
          type: 'BACKFILL_ACTIVITIES',
          createdAt: { gt: new Date(now - cooldownMs) },
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      if (recent) {
        throw new AppException(
          HttpStatus.TOO_MANY_REQUESTS,
          ErrorCode.RATE_LIMIT_EXCEEDED,
          'Manual sync limited to once per hour.',
          { retryAfterSeconds: Math.ceil((recent.createdAt.getTime() + cooldownMs - now) / 1000) },
        );
      }

      const from = conn.lastSyncAt
        ? Math.floor((conn.lastSyncAt.getTime() - 86_400_000) / 1000)
        : Math.floor((now - this.oauth.getBackfillDays() * 86_400_000) / 1000);

      await tx.syncJob.create({
        data: {
          type: 'BACKFILL_ACTIVITIES',
          userId,
          payload: { from, page: 1 },
        },
      });
    });
  }
}
