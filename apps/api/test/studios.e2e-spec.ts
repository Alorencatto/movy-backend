import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/database/prisma.service';

describe('Studios mode (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  async function registerUser(
    name: string,
    emailPrefix: string,
    roles: Array<'PERSONAL' | 'TRAINEE'>,
  ) {
    const email = `${emailPrefix}-${randomUUID().slice(0, 8)}@opengym.test`;
    const password = 'Str0ngP@ssw0rd!';
    const res = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({ name, email, password, roles })
      .expect(201);

    return {
      id: res.body.user.id as string,
      email,
      password,
      accessToken: res.body.accessToken as string,
    };
  }

  beforeAll(async () => {
    jest.setTimeout(60_000);
    process.env.NODE_ENV = 'test';
    process.env.AUTH_DISABLED = 'false';
    process.env.EMAIL_PROVIDER = 'noop';
    process.env.PUSH_PROVIDER = 'noop';
    process.env.OUTBOX_POLL_INTERVAL_MS = '0';
    process.env.THROTTLE_LIMIT = '1000';
    process.env.STORAGE_DRIVER = 'local';

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('creates studio, isolates coaches, migrates students and serves dashboard', async () => {
    const owner = await registerUser('Owner Studio', 'owner', ['PERSONAL']);
    const coach = await registerUser('Coach Studio', 'coach', ['PERSONAL']);
    const studentA = await registerUser('Student A', 'studa', ['TRAINEE']);
    const studentB = await registerUser('Student B', 'studb', ['TRAINEE']);

    const studioRes = await request(app.getHttpServer())
      .post('/v1/studios')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Studio E2E' })
      .expect(201);
    expect(studioRes.body.role).toBe('OWNER');
    const studioId = studioRes.body.id as string;

    await request(app.getHttpServer())
      .post(`/v1/studios/${studioId}/members`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ userId: coach.id, role: 'COACH' })
      .expect(201);

    // Owner invites studentA assigned to self
    const invA = await request(app.getHttpServer())
      .post(`/v1/studios/${studioId}/students/invitations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Student A' })
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${studentA.accessToken}`)
      .send({ token: invA.body.token })
      .expect(200);

    // Coach invites studentB
    const invB = await request(app.getHttpServer())
      .post(`/v1/studios/${studioId}/students/invitations`)
      .set('Authorization', `Bearer ${coach.accessToken}`)
      .send({ name: 'Student B' })
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${studentB.accessToken}`)
      .send({ token: invB.body.token })
      .expect(200);

    const ownerStudents = await request(app.getHttpServer())
      .get(`/v1/studios/${studioId}/students`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(ownerStudents.body.items).toHaveLength(2);

    const coachStudents = await request(app.getHttpServer())
      .get(`/v1/studios/${studioId}/students`)
      .set('Authorization', `Bearer ${coach.accessToken}`)
      .expect(200);
    expect(coachStudents.body.items).toHaveLength(1);
    expect(coachStudents.body.items[0].student.id).toBe(studentB.id);

    // Coach cannot read studentA summary (another coach's student, no personal link)
    await request(app.getHttpServer())
      .get(`/v1/students/${studentA.id}`)
      .set('Authorization', `Bearer ${coach.accessToken}`)
      .expect(404);

    // Owner can read both
    await request(app.getHttpServer())
      .get(`/v1/students/${studentA.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/v1/students/${studentB.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    const dashOwner = await request(app.getHttpServer())
      .get(`/v1/studios/${studioId}/dashboard`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(dashOwner.body.totals.active).toBe(2);

    const dashCoach = await request(app.getHttpServer())
      .get(`/v1/studios/${studioId}/dashboard`)
      .set('Authorization', `Bearer ${coach.accessToken}`)
      .expect(200);
    expect(dashCoach.body.totals.active).toBe(1);

    // migrate-my-students is idempotent for owner links already in studio
    const migrate = await request(app.getHttpServer())
      .post(`/v1/studios/${studioId}/migrate-my-students`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(201);
    expect(migrate.body.skipped + migrate.body.migrated).toBeGreaterThanOrEqual(1);

    // Cross-studio isolation
    const otherOwner = await registerUser('Other Owner', 'other', ['PERSONAL']);
    const otherStudio = await request(app.getHttpServer())
      .post('/v1/studios')
      .set('Authorization', `Bearer ${otherOwner.accessToken}`)
      .send({ name: 'Other Studio' })
      .expect(201);

    await request(app.getHttpServer())
      .get(`/v1/studios/${studioId}/students`)
      .set('Authorization', `Bearer ${otherOwner.accessToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get(`/v1/studios/${otherStudio.body.id}/dashboard`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(404);

    // Studio exercise + template
    const exercise = await request(app.getHttpServer())
      .post('/v1/exercises')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: `Studio Ex ${randomUUID().slice(0, 6)}`,
        category: 'legs',
        exerciseType: 'REPS',
        studioId,
      })
      .expect(201);
    expect(exercise.body.studioId).toBe(studioId);

    const listed = await request(app.getHttpServer())
      .get(`/v1/exercises?scope=studio&studioId=${studioId}`)
      .set('Authorization', `Bearer ${coach.accessToken}`)
      .expect(200);
    expect(listed.body.items.some((item: { id: string }) => item.id === exercise.body.id)).toBe(
      true,
    );

    const solo = await request(app.getHttpServer())
      .post('/v1/me/routines')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Base Solo' })
      .expect(201);

    const template = await request(app.getHttpServer())
      .post(`/v1/routines/${solo.body.id}/copy`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ asTemplate: true, studioId, name: 'Modelo Studio' })
      .expect(201);
    expect(template.body.kind).toBe('TEMPLATE');
    expect(template.body.studioId).toBe(studioId);

    // Cleanup soft-ish: disable studios to avoid clutter
    await prisma.studio.update({ where: { id: studioId }, data: { status: 'DISABLED' } });
    await prisma.studio.update({
      where: { id: otherStudio.body.id },
      data: { status: 'DISABLED' },
    });
  });
});
