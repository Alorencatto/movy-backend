import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { AppException } from '../../common/errors/app.exception';
import { PrismaService } from '../../database/prisma.service';
import { RunsService } from '../../runs/runs.service';
import type { ListExternalActivitiesQueryDto } from './dto/strava.dto';
import { StravaApiClient } from './strava-api.client';
import { StravaOauthService } from './strava-oauth.service';
import {
  bestPaceFromSplits,
  normalizeSplitsMetric,
  splitsToRunSegments,
  type NormalizedSplit,
} from './strava-splits.util';

@Injectable()
export class StravaActivitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly oauth: StravaOauthService,
    private readonly api: StravaApiClient,
    private readonly runs: RunsService,
  ) {}

  async list(userId: string, query: ListExternalActivitiesQueryDto) {
    this.oauth.assertConfigured();
    const page = query.page ?? 1;
    const perPage = query.perPage ?? 20;
    const where = {
      userId,
      provider: 'STRAVA' as const,
      status: 'ACTIVE' as const,
      ...(query.matchStatus ? { matchStatus: query.matchStatus } : {}),
      ...(query.from || query.to
        ? {
            startedAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.externalActivity.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      this.prisma.externalActivity.count({ where }),
    ]);

    return {
      items: items.map((a) => this.serialize(a)),
      page,
      perPage,
      total,
    };
  }

  async getOne(userId: string, id: string) {
    this.oauth.assertConfigured();
    const activity = await this.prisma.externalActivity.findFirst({
      where: { id, userId, provider: 'STRAVA' },
    });
    if (!activity) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.STRAVA_ACTIVITY_NOT_FOUND,
        'Activity not found.',
      );
    }
    return this.serialize(activity);
  }

  async getStreams(userId: string, id: string) {
    this.oauth.assertConfigured();
    const activity = await this.prisma.externalActivity.findFirst({
      where: { id, userId, provider: 'STRAVA', status: 'ACTIVE' },
    });
    if (!activity) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.STRAVA_ACTIVITY_NOT_FOUND,
        'Activity not found.',
      );
    }

    const conn = await this.prisma.stravaConnection.findUnique({ where: { userId } });
    if (!conn || conn.revokedAt) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.STRAVA_ACTIVITY_NOT_FOUND,
        'Activity not found.',
      );
    }

    const access = await this.oauth.getValidAccessToken(userId);
    const streams = await this.api.getActivityStreams(access, activity.providerActivityId);
    return this.downsampleStreams(streams, 500);
  }

  async matchToSession(userId: string, activityId: string, sessionId: string) {
    this.oauth.assertConfigured();
    const activity = await this.prisma.externalActivity.findFirst({
      where: { id: activityId, userId, provider: 'STRAVA', status: 'ACTIVE' },
    });
    if (!activity) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.STRAVA_ACTIVITY_NOT_FOUND,
        'Activity not found.',
      );
    }

    const existingLink = await this.prisma.sessionRun.findUnique({
      where: { externalActivityId: activity.id },
    });
    if (existingLink) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.RUN_SESSION_ALREADY_HAS_ACTIVITY,
        'Activity already matched to a session.',
      );
    }

    const session = await this.prisma.workoutSession.findFirst({
      where: { id: sessionId, traineeId: userId, modality: 'RUNNING' },
      include: { runData: true },
    });
    if (!session) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Run session not found.');
    }
    if (session.runData) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.RUN_SESSION_ALREADY_HAS_ACTIVITY,
        'Session already has run data.',
      );
    }

    const splits = Array.isArray(activity.splits)
      ? (activity.splits as unknown as NormalizedSplit[])
      : [];
    const avgPace =
      activity.distanceMeters > 0
        ? Math.round((activity.movingSeconds / activity.distanceMeters) * 1000)
        : null;
    const segments = splitsToRunSegments(splits);

    await this.prisma.$transaction(async (tx) => {
      await tx.sessionRun.create({
        data: {
          sessionId,
          source: 'STRAVA',
          externalActivityId: activity.id,
          distanceMeters: activity.distanceMeters,
          movingSeconds: activity.movingSeconds,
          elapsedSeconds: activity.elapsedSeconds,
          avgPaceSecPerKm: avgPace,
          bestPaceSecPerKm: bestPaceFromSplits(splits),
          avgHeartRate: activity.avgHeartRate,
          maxHeartRate: activity.maxHeartRate,
          elevationGainM: activity.elevationGainM,
          calories: activity.calories,
          segments: {
            create: segments.map((s) => ({
              position: s.position,
              kind: s.kind,
              distanceMeters: s.distanceMeters,
              durationSeconds: s.durationSeconds,
              avgPaceSecPerKm: s.avgPaceSecPerKm,
              avgHeartRate: s.avgHeartRate,
              elevationGainM: s.elevationGainM,
            })),
          },
        },
      });
      await tx.externalActivity.update({
        where: { id: activity.id },
        data: { matchStatus: 'MATCHED', matchedSessionId: sessionId },
      });
    });

    return this.getOne(userId, activityId);
  }

  async unmatch(userId: string, activityId: string) {
    this.oauth.assertConfigured();
    const activity = await this.prisma.externalActivity.findFirst({
      where: { id: activityId, userId, provider: 'STRAVA' },
      include: { sessionRun: true },
    });
    if (!activity) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.STRAVA_ACTIVITY_NOT_FOUND,
        'Activity not found.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      if (activity.sessionRun) {
        await tx.sessionRunSegment.deleteMany({
          where: { sessionRunId: activity.sessionRun.id },
        });
        await tx.sessionRun.delete({ where: { id: activity.sessionRun.id } });
      }
      await tx.externalActivity.update({
        where: { id: activity.id },
        data: {
          matchStatus: 'UNMATCHED',
          matchedSessionId: null,
          matchConfidence: null,
        },
      });
    });

    return this.getOne(userId, activityId);
  }

  async ignore(userId: string, activityId: string) {
    this.oauth.assertConfigured();
    const activity = await this.prisma.externalActivity.findFirst({
      where: { id: activityId, userId, provider: 'STRAVA' },
    });
    if (!activity) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.STRAVA_ACTIVITY_NOT_FOUND,
        'Activity not found.',
      );
    }
    await this.prisma.externalActivity.update({
      where: { id: activity.id },
      data: { matchStatus: 'IGNORED', matchedSessionId: null },
    });
    return this.getOne(userId, activityId);
  }

  async registerAsFreeRun(userId: string, activityId: string) {
    this.oauth.assertConfigured();
    const activity = await this.prisma.externalActivity.findFirst({
      where: { id: activityId, userId, provider: 'STRAVA', status: 'ACTIVE' },
    });
    if (!activity) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.STRAVA_ACTIVITY_NOT_FOUND,
        'Activity not found.',
      );
    }

    const splits = normalizeSplitsMetric(activity.splits as never);
    const avgPace =
      activity.distanceMeters > 0
        ? Math.round((activity.movingSeconds / activity.distanceMeters) * 1000)
        : null;

    const session = await this.runs.createFromExternalActivity({
      traineeId: userId,
      workoutId: null,
      routineId: null,
      routineRevision: null,
      workoutNameSnapshot: 'Corrida livre',
      startedAt: activity.startedAt,
      finishedAt: new Date(activity.startedAt.getTime() + activity.elapsedSeconds * 1000),
      externalActivityId: activity.id,
      distanceMeters: activity.distanceMeters,
      movingSeconds: activity.movingSeconds,
      elapsedSeconds: activity.elapsedSeconds,
      avgPaceSecPerKm: avgPace,
      bestPaceSecPerKm: bestPaceFromSplits(splits),
      avgHeartRate: activity.avgHeartRate,
      maxHeartRate: activity.maxHeartRate,
      elevationGainM: activity.elevationGainM,
      calories: activity.calories,
      segments: splitsToRunSegments(splits),
    });

    await this.prisma.externalActivity.update({
      where: { id: activity.id },
      data: { matchStatus: 'MATCHED', matchedSessionId: session.id },
    });

    return this.getOne(userId, activityId);
  }

  private serialize(activity: {
    id: string;
    provider: string;
    providerActivityId: string;
    sportType: string;
    name: string;
    startedAt: Date;
    elapsedSeconds: number;
    movingSeconds: number;
    distanceMeters: number;
    elevationGainM: number | null;
    avgSpeedMps: number | null;
    avgHeartRate: number | null;
    maxHeartRate: number | null;
    calories: number | null;
    isManual: boolean;
    splits: unknown;
    matchStatus: string;
    matchConfidence: number | null;
    matchedSessionId: string | null;
    fetchedAt: Date;
  }) {
    return {
      id: activity.id,
      provider: activity.provider.toLowerCase(),
      providerActivityId: activity.providerActivityId,
      sportType: activity.sportType,
      name: activity.name,
      startedAt: activity.startedAt.toISOString(),
      elapsedSeconds: activity.elapsedSeconds,
      movingSeconds: activity.movingSeconds,
      distanceMeters: activity.distanceMeters,
      elevationGainM: activity.elevationGainM,
      avgSpeedMps: activity.avgSpeedMps,
      avgHeartRate: activity.avgHeartRate,
      maxHeartRate: activity.maxHeartRate,
      calories: activity.calories,
      isManual: activity.isManual,
      splits: activity.splits,
      matchStatus: activity.matchStatus,
      matchConfidence: activity.matchConfidence,
      matchedSessionId: activity.matchedSessionId,
      fetchedAt: activity.fetchedAt.toISOString(),
      attribution: 'Powered by Strava',
    };
  }

  private downsampleStreams(
    streams: Record<string, unknown>,
    maxPoints: number,
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(streams)) {
      if (
        value &&
        typeof value === 'object' &&
        'data' in value &&
        Array.isArray((value as { data: unknown[] }).data)
      ) {
        const data = (value as { data: unknown[] }).data;
        if (data.length <= maxPoints) {
          result[key] = value;
          continue;
        }
        const step = Math.ceil(data.length / maxPoints);
        result[key] = {
          ...(value as object),
          data: data.filter((_, i) => i % step === 0).slice(0, maxPoints),
        };
      } else {
        result[key] = value;
      }
    }
    return result;
  }
}
