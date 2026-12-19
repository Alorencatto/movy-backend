import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { sha256Hex } from '../src/common/crypto/crypto.util';
import { PrismaService } from '../src/database/prisma.service';

describe('Progress summary (e2e)', () => {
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

  async function linkStudent(trainerToken: string, studentToken: string) {
    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainerToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ token: inv.body.token })
      .expect(200);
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
          name: 'Agachamento E2E Progress',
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

  it('enforces access, window validation, empty student zeros and dual role', async () => {
    const trainer = await registerUser('Progress Trainer', 'pst', ['PERSONAL']);
    const otherTrainer = await registerUser('Other Progress Trainer', 'pot', ['PERSONAL']);
    const student = await registerUser('Progress Student', 'pss', ['TRAINEE']);
    const dual = await registerUser('Dual Coach', 'pdc', ['PERSONAL', 'TRAINEE']);
    const stranger = await registerUser('Unlinked Student', 'pus', ['TRAINEE']);

    await linkStudent(trainer.accessToken, student.accessToken);
    await linkStudent(dual.accessToken, student.accessToken);

    const empty = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/progress-summary`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(empty.body.studentId).toBe(student.id);
    expect(empty.body.timezone).toBe('America/Sao_Paulo');
    expect(empty.body.strength.sessions).toBe(0);
    expect(empty.body.strength.volumeKg).toBe(0);
    expect(empty.body.running.sessions).toBe(0);
    expect(empty.body.adherence.pct).toBeNull();
    expect(empty.body.lastSessionAt).toBeNull();
    expect(new Date(empty.body.to).getTime() - new Date(empty.body.from).getTime()).toBeGreaterThan(
      26 * 24 * 60 * 60 * 1000,
    );

    await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/progress-summary`)
      .set('Authorization', `Bearer ${otherTrainer.accessToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get(`/v1/students/${randomUUID()}/progress-summary`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(404);

    const invalidUuid = await request(app.getHttpServer())
      .get('/v1/students/not-a-uuid/progress-summary')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(404);
    expect(invalidUuid.body.error.code).toBe('NOT_FOUND');

    await prisma.user.update({ where: { id: stranger.id }, data: { status: 'DISABLED' } });
    await request(app.getHttpServer())
      .get(`/v1/students/${stranger.id}/progress-summary`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(404);

    const inverted = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/progress-summary`)
      .query({ from: '2026-12-10T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(400);
    expect(inverted.body.error.code).toBe('VALIDATION_ERROR');

    await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/progress-summary`)
      .query({ from: 'not-a-date', to: '2026-12-01T00:00:00.000Z' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/progress-summary`)
      .query({ from: '2025-01-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(400);

    const dualView = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/progress-summary`)
      .set('Authorization', `Bearer ${dual.accessToken}`)
      .expect(200);
    expect(dualView.body.studentId).toBe(student.id);

    await request(app.getHttpServer())
      .get(`/v1/students/${stranger.id}/progress-summary`)
      .set('Authorization', `Bearer ${dual.accessToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/v1/students/${student.id}/link`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/progress-summary`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(404);
  });

  it('snapshots planned targets, keeps idempotency and ignores later routine edits', async () => {
    const trainer = await registerUser('Snapshot Trainer', 'snt', ['PERSONAL']);
    const student = await registerUser('Snapshot Student', 'sns', ['TRAINEE']);
    await linkStudent(trainer.accessToken, student.accessToken);

    const routineRes = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Plano Snapshot',
        workouts: [
          {
            name: 'Treino A',
            position: 1,
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 8, targetLoadKg: 60 }],
              },
            ],
          },
        ],
      })
      .expect(201);

    const routineId = routineRes.body.id as string;
    const workoutId = routineRes.body.workouts[0].id as string;
    const workoutExerciseId = routineRes.body.workouts[0].exercises[0].id as string;
    const plannedSetId = routineRes.body.workouts[0].exercises[0].plannedSets[0].id as string;

    await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/activate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    const sessionId = randomUUID();
    const sessionSetId = randomUUID();
    const payload = {
      id: sessionId,
      workoutId,
      routineRevision: 1,
      workoutNameSnapshot: 'Treino A',
      startedAt: '2026-12-09T12:00:00.000Z',
      finishedAt: '2026-12-09T12:40:00.000Z',
      exercises: [
        {
          id: randomUUID(),
          exerciseId: globalExerciseId,
          nameSnapshot: 'Agachamento',
          position: 1,
          sets: [
            {
              id: sessionSetId,
              plannedSetId,
              position: 1,
              type: 'WORK',
              reps: 8,
              loadKg: 60,
            },
          ],
        },
      ],
    };

    const created = await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send(payload)
      .expect(201);
    expect(created.body.exercises[0].sets[0].target).toEqual({ reps: 8, loadKg: 60 });

    await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send(payload)
      .expect(200);

    const conflict = await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        ...payload,
        exercises: [
          {
            ...payload.exercises[0],
            sets: [{ ...payload.exercises[0].sets[0], reps: 10 }],
          },
        ],
      })
      .expect(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

    await request(app.getHttpServer())
      .put(`/v1/routines/${routineId}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        baseRevision: 1,
        name: 'Plano Snapshot',
        workouts: [
          {
            id: workoutId,
            name: 'Treino A',
            position: 1,
            exercises: [
              {
                id: workoutExerciseId,
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [
                  {
                    id: plannedSetId,
                    position: 1,
                    type: 'WORK',
                    targetReps: 12,
                    targetLoadKg: 80,
                  },
                ],
              },
            ],
          },
        ],
      })
      .expect(200);

    const listed = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/workout-sessions`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(listed.body.items[0].exercises[0].sets[0].target).toEqual({ reps: 8, loadKg: 60 });

    const summary = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/progress-summary`)
      .query({ from: '2026-12-01T03:00:00.000Z', to: '2026-12-15T02:59:59.999Z' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(summary.body.strength.sessions).toBe(1);
    expect(summary.body.strength.volumeKg).toBe(480);
    expect(summary.body.strength.sessionsWithTarget).toBe(1);
  });

  it('computes adherence, timezone day boundary, running sources and volume rules', async () => {
    const trainer = await registerUser('Adherence Trainer', 'adt', ['PERSONAL']);
    const student = await registerUser('Adherence Student', 'ads', ['TRAINEE']);
    await linkStudent(trainer.accessToken, student.accessToken);

    await prisma.user.update({
      where: { id: student.id },
      data: { timezone: 'America/Sao_Paulo' },
    });

    const routineRes = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Plano Aderencia',
        workouts: [
          {
            name: 'Quarta',
            position: 1,
            scheduledWeekday: 'WEDNESDAY',
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [
                  { position: 1, type: 'WARMUP', targetReps: 10, targetLoadKg: 20 },
                  { position: 2, type: 'WORK', targetReps: 8, targetLoadKg: 50 },
                ],
              },
            ],
          },
          {
            name: 'Data fixa',
            position: 2,
            scheduledDate: '2026-12-11',
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 8, targetLoadKg: 40 }],
              },
            ],
          },
          {
            name: 'Livre',
            position: 3,
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 8, targetLoadKg: 40 }],
              },
            ],
          },
          {
            name: 'Corrida domingo',
            position: 4,
            modality: 'RUNNING',
            runType: 'EASY',
            scheduledWeekday: 'SUNDAY',
            exercises: [],
            segments: [{ position: 1, role: 'WORK', targetDistanceMeters: 5000 }],
          },
        ],
      })
      .expect(201);

    const routineId = routineRes.body.id as string;
    const wednesdayWorkoutId = routineRes.body.workouts.find((w: { name: string }) => w.name === 'Quarta')
      .id as string;
    const freeWorkoutId = routineRes.body.workouts.find((w: { name: string }) => w.name === 'Livre')
      .id as string;
    const runWorkoutId = routineRes.body.workouts.find(
      (w: { name: string }) => w.name === 'Corrida domingo',
    ).id as string;

    await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/activate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: randomUUID(),
        workoutId: wednesdayWorkoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'Quarta',
        startedAt: '2026-12-10T01:00:00.000Z',
        finishedAt: '2026-12-10T01:40:00.000Z',
        exercises: [
          {
            id: randomUUID(),
            exerciseId: globalExerciseId,
            nameSnapshot: 'Agachamento',
            position: 1,
            sets: [
              { id: randomUUID(), position: 1, type: 'WARMUP', reps: 10, loadKg: 20 },
              { id: randomUUID(), position: 2, type: 'WORK', reps: 8, loadKg: 50 },
              { id: randomUUID(), position: 3, type: 'WORK', reps: 8, loadKg: null },
            ],
          },
        ],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: randomUUID(),
        workoutId: freeWorkoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'Livre',
        startedAt: '2026-12-12T15:00:00.000Z',
        finishedAt: '2026-12-12T15:30:00.000Z',
        exercises: [
          {
            id: randomUUID(),
            exerciseId: globalExerciseId,
            nameSnapshot: 'Agachamento',
            position: 1,
            sets: [{ id: randomUUID(), position: 1, type: 'WORK', reps: 8, loadKg: 40 }],
          },
        ],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/v1/me/run-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: randomUUID(),
        source: 'MANUAL',
        workoutId: runWorkoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'Corrida domingo',
        startedAt: '2026-12-13T12:00:00.000Z',
        finishedAt: '2026-12-13T12:40:00.000Z',
        distanceMeters: 5000,
        movingSeconds: 1500,
        elapsedSeconds: 1600,
      })
      .expect(201);

    const stravaSessionId = randomUUID();
    await prisma.workoutSession.create({
      data: {
        id: stravaSessionId,
        traineeId: student.id,
        workoutId: runWorkoutId,
        routineId,
        workoutNameSnapshot: 'Corrida Strava',
        modality: 'RUNNING',
        startedAt: new Date('2026-12-13T18:00:00.000Z'),
        finishedAt: new Date('2026-12-13T18:30:00.000Z'),
        status: 'COMPLETED',
        requestHash: sha256Hex(`strava-${stravaSessionId}`),
        runData: {
          create: {
            source: 'STRAVA',
            distanceMeters: 9000,
            movingSeconds: 2700,
            elapsedSeconds: 2800,
          },
        },
      },
    });

    const summary = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/progress-summary`)
      .query({ from: '2026-12-07T03:00:00.000Z', to: '2026-12-14T02:59:59.999Z' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    expect(summary.body.adherence.planned).toBe(3);
    expect(summary.body.adherence.completed).toBe(2);
    expect(summary.body.adherence.extraSessions).toBe(1);
    expect(summary.body.adherence.pct).toBe(66.67);
    expect(summary.body.strength.volumeKg).toBe(720);
    expect(summary.body.running.sessions).toBe(1);
    expect(summary.body.running.distanceMeters).toBe(5000);
    expect(summary.body.lastSessionAt).toBe('2026-12-13T12:00:00.000Z');
    expect(summary.body.strength.previous.sessions).toBe(0);
    expect(summary.body.strength.volumeDeltaPct).toBeNull();
  });
});
