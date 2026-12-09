import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { AppException } from '../../common/errors/app.exception';
import { PrismaService } from '../../database/prisma.service';
import { StravaOauthService } from './strava-oauth.service';

@Injectable()
export class StravaWebhookService {
  private readonly logger = new Logger(StravaWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly oauth: StravaOauthService,
  ) {}

  verifySubscription(query: {
    'hub.mode'?: string;
    'hub.challenge'?: string;
    'hub.verify_token'?: string;
  }): { 'hub.challenge': string } {
    this.oauth.assertConfigured();
    const expected = this.oauth.getWebhookVerifyToken();
    if (
      query['hub.mode'] !== 'subscribe' ||
      !query['hub.challenge'] ||
      !expected ||
      query['hub.verify_token'] !== expected
    ) {
      throw new AppException(HttpStatus.FORBIDDEN, ErrorCode.FORBIDDEN, 'Invalid verify token.');
    }
    return { 'hub.challenge': query['hub.challenge'] };
  }

  async ingestEvent(body: Record<string, unknown>): Promise<void> {
    this.oauth.assertConfigured();
    const subscriptionId = this.oauth.getWebhookSubscriptionId();
    if (
      subscriptionId &&
      body.subscription_id != null &&
      String(body.subscription_id) !== subscriptionId
    ) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'Invalid subscription id.',
      );
    }

    const objectType = body.object_type;
    const objectId = body.object_id;
    const aspectType = body.aspect_type;
    const ownerId = body.owner_id;
    const eventTimeRaw = body.event_time;

    if (
      objectType == null ||
      objectId == null ||
      aspectType == null ||
      ownerId == null ||
      eventTimeRaw == null
    ) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Missing required webhook fields.',
      );
    }

    const eventTime =
      typeof eventTimeRaw === 'number'
        ? new Date(eventTimeRaw * 1000)
        : new Date(String(eventTimeRaw));

    try {
      await this.prisma.stravaWebhookEvent.create({
        data: {
          objectType: String(objectType),
          objectId: String(objectId),
          aspectType: String(aspectType),
          ownerId: String(ownerId),
          subscriptionId: body.subscription_id != null ? String(body.subscription_id) : null,
          eventTime,
          payload: body as never,
        },
      });
    } catch (error) {
      // Unique violation = redelivery
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code: string }).code === 'P2002'
      ) {
        this.logger.debug({ event: 'strava.webhook.duplicate' });
        return;
      }
      throw error;
    }

    const connection = await this.prisma.stravaConnection.findUnique({
      where: { athleteId: BigInt(String(ownerId)) },
    });

    if (!connection) {
      await this.prisma.stravaWebhookEvent.updateMany({
        where: {
          objectType: String(objectType),
          objectId: String(objectId),
          aspectType: String(aspectType),
          eventTime,
        },
        data: { status: 'IGNORED' },
      });
      return;
    }

    const updates = (body.updates ?? {}) as Record<string, unknown>;
    if (
      String(objectType) === 'athlete' &&
      String(aspectType) === 'update' &&
      updates.authorized === false
    ) {
      await this.prisma.syncJob.create({
        data: {
          type: 'REVOKE_CONNECTION',
          userId: connection.userId,
          payload: { reason: 'webhook_deauthorized' },
        },
      });
      return;
    }

    if (String(objectType) !== 'activity') {
      return;
    }

    if (String(aspectType) === 'delete') {
      await this.prisma.syncJob.create({
        data: {
          type: 'DELETE_ACTIVITY',
          userId: connection.userId,
          payload: { activityId: String(objectId) },
        },
      });
      return;
    }

    if (String(aspectType) === 'create' || String(aspectType) === 'update') {
      await this.prisma.syncJob.create({
        data: {
          type: 'IMPORT_ACTIVITY',
          userId: connection.userId,
          payload: { activityId: String(objectId) },
        },
      });
    }
  }
}
