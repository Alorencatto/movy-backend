import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/database/prisma.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { NotificationType, PUSH_PROVIDER, PushDeliveryError } from '../src/notifications/push.types';

describe('Notification preferences and delivery', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const push = { send: jest.fn() };
  const cronSecret = 'notification-test-worker-secret-local';
  let userId: string;
  let authorization: string;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_DISABLED = 'false';
    process.env.OUTBOX_POLL_INTERVAL_MS = '0';
    process.env.CRON_SECRET = cronSecret;
    const { AppModule } = await import('../src/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PUSH_PROVIDER)
      .useValue(push)
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const registered = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({
        name: 'Push Test',
        email: `push-${randomUUID()}@opengym.test`,
        password: 'Str0ngP@ssw0rd!',
        roles: ['TRAINEE'],
      }).expect(201);
    userId = registered.body.user.id;
    authorization = `Bearer ${registered.body.accessToken}`;
  });

  afterAll(async () => {
    await app?.close();
    delete process.env.CRON_SECRET;
  });

  it('respects preferences, skips self-notifications and removes rejected device tokens', async () => {
    const service = app.get(NotificationsService);
    await request(app.getHttpServer()).get('/v1/internal/notifications/tick').expect(401);

    await request(app.getHttpServer()).get('/v1/me/notification-preferences')
      .set('Authorization', authorization)
      .expect(200, { chat: true, treino: true, aula: true, sessao: true, parado: false, conta: true });

    await request(app.getHttpServer()).patch('/v1/me/notification-preferences')
      .set('Authorization', authorization)
      .send({ treino: false })
      .expect(200, { chat: true, treino: false, aula: true, sessao: true, parado: false, conta: true });

    const token = randomUUID();
    const registeredDevice = await request(app.getHttpServer()).post('/v1/me/device-tokens')
      .set('Authorization', authorization)
      .send({ platform: 'ANDROID', token })
      .expect(201);

    const ignoredKey = `ignored:${randomUUID()}`;
    await service.enqueue(userId, NotificationType.WORKOUT_TODAY, { message: 'Muted' }, ignoredKey);
    const selfKey = `self:${randomUUID()}`;
    await service.enqueue(userId, NotificationType.LINK_ENDED, { senderId: userId }, selfKey);
    const invalidKey = `invalid:${randomUUID()}`;
    await service.enqueue(userId, NotificationType.LINK_ENDED, { message: 'Vínculo encerrado' }, invalidKey);
    await service.enqueue(userId, NotificationType.LINK_ENDED, { message: 'Vínculo encerrado' }, invalidKey);

    push.send.mockImplementation(({ token: received }) => {
      if (received === token) throw new PushDeliveryError(404, true);
      return { providerMessageId: null };
    });
    await request(app.getHttpServer()).get('/v1/internal/notifications/tick')
      .set('Authorization', `Bearer ${cronSecret}`).expect(200);

    // Other suites may have created pending notifications ahead of this fixture.
    for (let batch = 0; batch < 10; batch++) {
      const item = await prisma.outboxNotification.findUnique({ where: { eventKey: invalidKey } });
      if (item?.status !== 'PENDING') break;
      await service.processOutboxBatch();
    }

    expect(push.send.mock.calls.filter(([message]) => message.token === token)).toEqual([
      [expect.objectContaining({ platform: 'ANDROID', data: { tipo: 'vinculo' }, url: '/alunos' })],
    ]);
    expect(await prisma.devicePushToken.findUnique({ where: { id: registeredDevice.body.id } })).toBeNull();
    expect(await prisma.outboxNotification.findUnique({ where: { eventKey: selfKey } })).toBeNull();
  });
});
