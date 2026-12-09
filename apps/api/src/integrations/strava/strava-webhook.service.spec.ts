import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { StravaWebhookService } from './strava-webhook.service';

describe('StravaWebhookService', () => {
  const oauth = {
    assertConfigured: jest.fn(),
    getWebhookVerifyToken: jest.fn(() => 'verify-token-at-least-32-chars-long!!'),
    getWebhookSubscriptionId: jest.fn(() => 'sub-1'),
  };

  const prisma = {
    stravaWebhookEvent: {
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    stravaConnection: {
      findUnique: jest.fn(),
    },
    syncJob: {
      create: jest.fn(),
    },
  };

  const service = new StravaWebhookService(prisma as never, oauth as never);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects wrong verify token with 403', () => {
    expect(() =>
      service.verifySubscription({
        'hub.mode': 'subscribe',
        'hub.challenge': 'abc',
        'hub.verify_token': 'wrong',
      }),
    ).toThrow(AppException);
    try {
      service.verifySubscription({
        'hub.mode': 'subscribe',
        'hub.challenge': 'abc',
        'hub.verify_token': 'wrong',
      });
    } catch (e) {
      expect((e as AppException).getStatus()).toBe(HttpStatus.FORBIDDEN);
    }
  });

  it('rejects payload missing object_type with 400', async () => {
    await expect(
      service.ingestEvent({
        object_id: 1,
        aspect_type: 'create',
        owner_id: 2,
        event_time: 1,
        subscription_id: 'sub-1',
      }),
    ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
  });

  it('ignores duplicate webhook events without creating a new job', async () => {
    prisma.stravaWebhookEvent.create.mockRejectedValue({ code: 'P2002' });
    await expect(
      service.ingestEvent({
        object_type: 'activity',
        object_id: 99,
        aspect_type: 'create',
        owner_id: 7,
        event_time: 1_700_000_000,
        subscription_id: 'sub-1',
      }),
    ).resolves.toBeUndefined();
    expect(prisma.syncJob.create).not.toHaveBeenCalled();
  });
});
