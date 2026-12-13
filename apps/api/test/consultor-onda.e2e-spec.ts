import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/database/prisma.service';

describe('Consultor Onda 1–2 (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let globalExerciseId: string;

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

    let muscle = await prisma.muscle.findFirst({ select: { id: true } });
    if (!muscle) {
      muscle = await prisma.muscle.create({
        data: { name: 'Quadríceps', slug: `quad-${randomUUID().slice(0, 6)}` },
        select: { id: true },
      });
    }

    const existing = await prisma.exercise.findFirst({
      where: { ownerId: null, studioId: null, status: 'ACTIVE' },
      select: { id: true },
    });
    if (existing) {
      globalExerciseId = existing.id;
    } else {
      const created = await prisma.exercise.create({
        data: {
          ownerId: null,
          name: 'Agachamento E2E Consultor',
          category: 'legs',
          exerciseType: 'REPS',
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      globalExerciseId = created.id;
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('portfolio, system templates, duplicate workout and timeline', async () => {
    const trainer = await registerUser('Consultor Trainer', 'ctr', ['PERSONAL']);
    const student = await registerUser('Consultor Student', 'cst', ['TRAINEE']);

    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ name: 'Consultor Student', whatsapp: '+5511987654321' })
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    const portfolioEmpty = await request(app.getHttpServer())
      .get('/v1/me/portfolio')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(portfolioEmpty.body.inactivityDaysThreshold).toBe(7);
    expect(portfolioEmpty.body.totals.active).toBe(1);
    expect(portfolioEmpty.body.totals.withoutActivePlan).toBe(1);
    expect(portfolioEmpty.body.totals.stalled).toBe(1);
    expect(
      portfolioEmpty.body.alerts.some(
        (a: { studentId: string; kind: string }) =>
          a.studentId === student.id && a.kind === 'NO_ACTIVE_PLAN',
      ),
    ).toBe(true);

    const systemAuthorId = '00000000-0000-4000-8000-0000000000aa';
    await prisma.user.upsert({
      where: { id: systemAuthorId },
      update: { status: 'DISABLED' },
      create: {
        id: systemAuthorId,
        name: 'Movy Sistema',
        email: `system-${randomUUID().slice(0, 8)}@movytreinos.internal`,
        status: 'DISABLED',
        passwordHash:
          '$argon2id$v=19$m=65536,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        roles: { create: [{ role: 'PERSONAL' }] },
      },
    });

    const systemTemplateId = randomUUID();
    await prisma.routine.create({
      data: {
        id: systemTemplateId,
        authorId: systemAuthorId,
        traineeId: systemAuthorId,
        name: 'Modelo Movy E2E',
        status: 'DRAFT',
        kind: 'TEMPLATE',
        isSystem: true,
        revision: 1,
        workouts: {
          create: {
            name: 'Treino A',
            position: 1,
            modality: 'STRENGTH',
            exercises: {
              create: {
                exerciseId: globalExerciseId,
                position: 1,
                restSeconds: 60,
                plannedSets: {
                  create: {
                    position: 1,
                    type: 'WORK',
                    targetReps: 10,
                  },
                },
              },
            },
          },
        },
      },
    });

    const systemList = await request(app.getHttpServer())
      .get('/v1/me/routine-templates?scope=system')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    const listed = systemList.body.items.find((t: { id: string }) => t.id === systemTemplateId);
    expect(listed).toBeTruthy();
    expect(listed.isSystem).toBe(true);

    await request(app.getHttpServer())
      .patch(`/v1/routine-templates/${systemTemplateId}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ name: 'Hack' })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/v1/routine-templates/${systemTemplateId}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(403);

    const applied = await request(app.getHttpServer())
      .post(`/v1/routine-templates/${systemTemplateId}/apply`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ traineeId: student.id, name: 'Do modelo Movy' })
      .expect(201);
    expect(applied.body.kind).toBe('ASSIGNED');
    expect(applied.body.status).toBe('DRAFT');
    expect(applied.body.isSystem).toBe(false);
    expect(applied.body.workouts).toHaveLength(1);

    const workoutId = applied.body.workouts[0].id as string;
    const duplicated = await request(app.getHttpServer())
      .post(`/v1/routines/${applied.body.id}/workouts/${workoutId}/duplicate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ name: 'Treino B' })
      .expect(201);
    expect(duplicated.body.revision).toBe(applied.body.revision + 1);
    expect(duplicated.body.workouts).toHaveLength(2);
    expect(duplicated.body.workouts.map((w: { name: string }) => w.name)).toEqual(
      expect.arrayContaining(['Treino A', 'Treino B']),
    );

    await request(app.getHttpServer())
      .post(`/v1/routines/${applied.body.id}/activate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    const finishedAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const startedAt = new Date(finishedAt.getTime() - 45 * 60 * 1000);
    await prisma.workoutSession.create({
      data: {
        id: randomUUID(),
        traineeId: student.id,
        routineId: applied.body.id,
        workoutId: duplicated.body.workouts[0].id,
        workoutNameSnapshot: 'Treino A',
        modality: 'STRENGTH',
        startedAt,
        finishedAt,
        status: 'COMPLETED',
        requestHash: `e2e-consultor-${randomUUID()}`,
        feedback: 'Peso ok',
        effortRating: 7,
      },
    });

    const portfolio = await request(app.getHttpServer())
      .get('/v1/me/portfolio')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(portfolio.body.totals.withoutActivePlan).toBe(0);
    expect(portfolio.body.totals.stalled).toBe(1);
    expect(
      portfolio.body.alerts.some(
        (a: { studentId: string; kind: string; whatsapp: string | null }) =>
          a.studentId === student.id &&
          a.kind === 'INACTIVE' &&
          a.whatsapp === '+5511987654321',
      ),
    ).toBe(true);

    const timeline = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/timeline?periodDays=180`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(timeline.body.periodDays).toBe(180);
    expect(
      timeline.body.items.some(
        (i: { type: string; feedback?: string | null }) =>
          i.type === 'WORKOUT_SESSION' && i.feedback === 'Peso ok',
      ),
    ).toBe(true);
    expect(timeline.body.items.some((i: { type: string }) => i.type === 'PLAN_ACTIVATED')).toBe(
      true,
    );

    const exercises = await request(app.getHttpServer())
      .get('/v1/exercises?scope=global&limit=5')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(exercises.body.items[0].origin).toBe('SYSTEM');
  });
});
