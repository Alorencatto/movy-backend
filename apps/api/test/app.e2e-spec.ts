import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import * as path from 'node:path';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { sha256Hex } from '../src/common/crypto/crypto.util';
import { PrismaService } from '../src/database/prisma.service';
import { EMAIL_PROVIDER, type EmailProvider } from '../src/email/email.types';

// Minimal valid 1x1 PNG buffer
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe('Movy Backend MVP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const uploadTestDir = path.resolve(__dirname, '..', 'tmp-test-uploads');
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
      refreshToken: res.body.refreshToken as string,
    };
  }

  beforeAll(async () => {
    jest.setTimeout(60_000);
    process.env.NODE_ENV = 'test';
    process.env.AUTH_DISABLED = 'false';
    process.env.UPLOAD_DIR = uploadTestDir;
    process.env.UPLOAD_MAX_BYTES = '102400'; // 100 KB for fast limit testing
    process.env.VIDEO_UPLOAD_MAX_BYTES = '102400';
    process.env.STORAGE_DRIVER = 'local';
    process.env.EMAIL_PROVIDER = 'noop';
    process.env.PUSH_PROVIDER = 'noop';
    process.env.OUTBOX_POLL_INTERVAL_MS = '0';
    process.env.THROTTLE_LIMIT = '1000';

    const { AppModule } = await import('../src/app.module');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);

    // Ensure at least one muscle and one global exercise exist for tests
    const muscleCount = await prisma.muscle.count();
    if (muscleCount === 0) {
      await prisma.muscle.create({
        data: { name: 'Quadríceps', slug: 'quadriceps' },
      });
    }

    const existingGlobal = await prisma.exercise.findFirst({
      where: { ownerId: null, status: 'ACTIVE' },
      select: { id: true },
    });
    if (existingGlobal) {
      globalExerciseId = existingGlobal.id;
    } else {
      const created = await prisma.exercise.create({
        data: {
          ownerId: null,
          name: 'Agachamento E2E',
          category: 'legs',
          exerciseType: 'REPS',
          instructions: 'Executar com postura neutra.',
        },
      });
      globalExerciseId = created.id;
    }
  });

  afterAll(async () => {
    await app.close();
    await rm(uploadTestDir, { recursive: true, force: true });
  });

  it('Health & readiness endpoints respond cleanly and return X-Request-Id', async () => {
    const health = await request(app.getHttpServer()).get('/v1/health').expect(200);
    expect(health.body.status).toBe('ok');
    expect(health.headers['x-request-id']).toBeDefined();

    const ready = await request(app.getHttpServer()).get('/v1/health/ready').expect(200);
    expect(ready.body.status).toBe('ready');
    expect(ready.body.database).toBe('ok');
  });

  it('PATCH /me updates name/timezone/cref and password/change revokes sessions', async () => {
    const user = await registerUser('Profile User', 'profile', ['PERSONAL']);

    const me = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(me.body.timezone).toBe('America/Sao_Paulo');
    expect(me.body.cref).toBeNull();

    const patched = await request(app.getHttpServer())
      .patch('/v1/me')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ name: 'Profile Updated', timezone: 'America/Manaus', cref: '123456-G/SP' })
      .expect(200);
    expect(patched.body.name).toBe('Profile Updated');
    expect(patched.body.timezone).toBe('America/Manaus');
    expect(patched.body.cref).toBe('123456-G/SP');

    const cleared = await request(app.getHttpServer())
      .patch('/v1/me')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ cref: null })
      .expect(200);
    expect(cleared.body.cref).toBeNull();
    expect(cleared.body.name).toBe('Profile Updated');

    await request(app.getHttpServer())
      .post('/v1/auth/password/change')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ currentPassword: 'wrong-password', newPassword: 'N3wStr0ngP@ss!' })
      .expect(400);

    const changed = await request(app.getHttpServer())
      .post('/v1/auth/password/change')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ currentPassword: user.password, newPassword: 'N3wStr0ngP@ss!' })
      .expect(200);
    expect(changed.body.changed).toBe(true);

    await request(app.getHttpServer())
      .post('/v1/auth/refresh')
      .send({ refreshToken: user.refreshToken })
      .expect(401);

    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(401);

    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: user.email, password: 'N3wStr0ngP@ss!' })
      .expect(200);
  });

  it('Auth login, refresh token rotation, reuse detection, and logout work securely', async () => {
    const user = await registerUser('Auth User', 'auth', ['TRAINEE']);

    // Bad password returns 401 without revealing user existence
    const badLogin = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: user.email, password: 'WrongPassword!' })
      .expect(401);
    expect(badLogin.body.error.code).toBe('INVALID_CREDENTIALS');

    const unknownLogin = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'does-not-exist@opengym.test', password: 'WrongPassword!' })
      .expect(401);
    expect(unknownLogin.body.error.code).toBe('INVALID_CREDENTIALS');

    // Rotate refresh token
    const refreshed = await request(app.getHttpServer())
      .post('/v1/auth/refresh')
      .send({ refreshToken: user.refreshToken })
      .expect(200);
    expect(refreshed.body.accessToken).toBeDefined();
    expect(refreshed.body.refreshToken).not.toBe(user.refreshToken);

    // Reusing already-rotated refresh token triggers reuse detection and revokes active family
    const reuse = await request(app.getHttpServer())
      .post('/v1/auth/refresh')
      .send({ refreshToken: user.refreshToken })
      .expect(401);
    expect(reuse.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // Newly issued token was also revoked by reuse detection
    await request(app.getHttpServer())
      .post('/v1/auth/refresh')
      .send({ refreshToken: refreshed.body.refreshToken })
      .expect(401);

    // Re-login and logout
    const login2 = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(200);

    await request(app.getHttpServer())
      .post('/v1/auth/logout')
      .set('Authorization', `Bearer ${login2.body.accessToken}`)
      .send({ refreshToken: login2.body.refreshToken })
      .expect(200);

    await request(app.getHttpServer())
      .post('/v1/auth/refresh')
      .send({ refreshToken: login2.body.refreshToken })
      .expect(401);
  });

  it('Test 1: Solo trainee creates routine & session; unlinked personal cannot access anything', async () => {
    const solo = await registerUser('Solo Trainee', 'solo', ['TRAINEE']);
    const unlinkedTrainer = await registerUser('Unlinked Personal', 'unlinked-pt', ['PERSONAL']);

    const routineRes = await request(app.getHttpServer())
      .post('/v1/me/routines')
      .set('Authorization', `Bearer ${solo.accessToken}`)
      .send({
        name: 'Rotina Solo',
        workouts: [
          {
            name: 'Treino A',
            position: 1,
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                restSeconds: 90,
                groupKey: 'A',
                plannedSets: [
                  {
                    position: 1,
                    type: 'WORK',
                    targetReps: 10,
                    targetLoadKg: 50,
                    restSeconds: 60,
                  },
                  {
                    position: 2,
                    type: 'WORK',
                    targetReps: 8,
                    targetLoadKg: 55,
                    restSeconds: 120,
                  },
                ],
              },
            ],
          },
        ],
      })
      .expect(201);

    expect(routineRes.body.workouts[0].exercises[0].groupKey).toBe('A');
    expect(routineRes.body.workouts[0].exercises[0].plannedSets[0].restSeconds).toBe(60);
    expect(routineRes.body.workouts[0].exercises[0].plannedSets[1].restSeconds).toBe(120);

    const routineId = routineRes.body.id as string;
    const workoutId = routineRes.body.workouts[0].id as string;

    await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/activate`)
      .set('Authorization', `Bearer ${solo.accessToken}`)
      .expect(200);

    const sessionId = randomUUID();
    const createdSession = await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${solo.accessToken}`)
      .send({
        id: sessionId,
        workoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'Treino A',
        startedAt: '2026-12-07T10:00:00Z',
        finishedAt: '2026-12-07T10:45:00Z',
        feedback: 'Bom treino',
        effortRating: 8,
        source: 'APPLE_WATCH',
        exercises: [
          {
            id: randomUUID(),
            exerciseId: globalExerciseId,
            nameSnapshot: 'Agachamento',
            position: 1,
            sets: [
              {
                id: randomUUID(),
                position: 1,
                type: 'WORK',
                reps: 10,
                loadKg: 52.5,
                durationSeconds: null,
              },
            ],
          },
        ],
      })
      .expect(201);
    expect(createdSession.body.source).toBe('APPLE_WATCH');
    expect(createdSession.body.personalReply).toBeNull();

    const sessions = await request(app.getHttpServer())
      .get('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${solo.accessToken}`)
      .expect(200);
    expect(sessions.body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: sessionId,
        effortRating: 8,
        source: 'APPLE_WATCH',
        personalReply: null,
      }),
    ]));

    const summary = await request(app.getHttpServer())
      .get('/v1/me/workout-sessions/summary')
      .set('Authorization', `Bearer ${solo.accessToken}`)
      .expect(200);
    expect(summary.body.strength).toBeGreaterThanOrEqual(1);
    expect(summary.body.running).toBe(0);
    expect(summary.body.since).toBeTruthy();

    const secondRoutine = await request(app.getHttpServer())
      .post('/v1/me/routines')
      .set('Authorization', `Bearer ${solo.accessToken}`)
      .send({ name: 'Novo plano' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/v1/routines/${secondRoutine.body.id}/activate`)
      .set('Authorization', `Bearer ${solo.accessToken}`)
      .expect(200);
    const archived = await request(app.getHttpServer())
      .get('/v1/routines?status=ARCHIVED')
      .set('Authorization', `Bearer ${solo.accessToken}`)
      .expect(200);
    expect(archived.body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: routineId, status: 'ARCHIVED' }),
    ]));
    await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/unarchive`)
      .set('Authorization', `Bearer ${solo.accessToken}`)
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe('DRAFT'));

    // Unlinked personal gets 404 on student, routine, and sessions
    await request(app.getHttpServer())
      .get(`/v1/students/${solo.id}`)
      .set('Authorization', `Bearer ${unlinkedTrainer.accessToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get(`/v1/routines/${routineId}`)
      .set('Authorization', `Bearer ${unlinkedTrainer.accessToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get(`/v1/students/${solo.id}/workout-sessions`)
      .set('Authorization', `Bearer ${unlinkedTrainer.accessToken}`)
      .expect(404);
  });

  it('Test 2: Expired/revoked/reused invitations fail; concurrent accept creates at most one link', async () => {
    const trainer = await registerUser('Trainer Two', 'pt2', ['PERSONAL']);
    const student = await registerUser('Student Two', 'st2', ['TRAINEE']);
    const studentB = await registerUser('Student B', 'st2b', ['TRAINEE']);

    // Revoked invitation
    const invRevoke = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ name: 'Convidado Revogado', goal: 'HEALTH' })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/v1/invitations/${invRevoke.body.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    // Idempotent revoke + listing no longer returns cancelled invite
    await request(app.getHttpServer())
      .delete(`/v1/invitations/${invRevoke.body.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    const afterRevoke = await request(app.getHttpServer())
      .get('/v1/students')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(
      afterRevoke.body.pendingInvitations.some((i: { id: string }) => i.id === invRevoke.body.id),
    ).toBe(false);

    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: invRevoke.body.token })
      .expect(409);

    // Expired invitation
    const expiredToken = `expired-token-${randomUUID()}`;
    await prisma.invitation.create({
      data: {
        trainerId: trainer.id,
        tokenHash: sha256Hex(expiredToken),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: expiredToken })
      .expect(409);

    // Concurrent accepts on the same valid invitation -> only one succeeds
    const invValid = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(201);

    const [accept1, accept2] = await Promise.all([
      request(app.getHttpServer())
        .post('/v1/invitations/accept')
        .set('Authorization', `Bearer ${student.accessToken}`)
        .send({ token: invValid.body.token }),
      request(app.getHttpServer())
        .post('/v1/invitations/accept')
        .set('Authorization', `Bearer ${student.accessToken}`)
        .send({ token: invValid.body.token }),
    ]);

    const statuses = [accept1.status, accept2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const activeLinks = await prisma.trainerStudentLink.count({
      where: { trainerId: trainer.id, studentId: student.id, status: 'ACTIVE' },
    });
    expect(activeLinks).toBe(1);

    // Repetition by same student or another student is rejected
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: invValid.body.token })
      .expect(409);

    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${studentB.accessToken}`)
      .send({ token: invValid.body.token })
      .expect(409);
  });

  it('Test 3 & 7: Cross-trainer isolation, link termination, offline revision update & LINK_REVOKED', async () => {
    const trainerA = await registerUser('Trainer A', 'pta', ['PERSONAL']);
    const trainerB = await registerUser('Trainer B', 'ptb', ['PERSONAL']);
    const student = await registerUser('Student Three', 'st3', ['TRAINEE']);

    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .send({})
      .expect(201);

    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    // Trainer A creates & activates a routine for student
    const routineRes = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .send({
        name: 'Plano Trainer A',
        workouts: [
          {
            name: 'Treino A v1',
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

    await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/activate`)
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .expect(200);

    // Trainer B cannot access Trainer A's student
    await request(app.getHttpServer())
      .get(`/v1/students/${student.id}`)
      .set('Authorization', `Bearer ${trainerB.accessToken}`)
      .expect(404);

    // Student downloads offline package at revision 1
    const pkg = await request(app.getHttpServer())
      .get(`/v1/me/workouts/${workoutId}/offline-package`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(pkg.body.routineRevision).toBe(1);

    // Trainer A updates routine to revision 2 while student is offline
    await request(app.getHttpServer())
      .put(`/v1/routines/${routineId}`)
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .send({
        baseRevision: 1,
        name: 'Plano Trainer A Atualizado',
        workouts: [
          {
            name: 'Treino A v2',
            position: 1,
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 12, targetLoadKg: 70 }],
              },
            ],
          },
        ],
      })
      .expect(200);

    // Student comes online and submits session from revision 1 -> accepted with snapshot & planUpdateAvailable=true
    const session1Id = randomUUID();
    const submit1 = await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: session1Id,
        workoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'Treino A v1',
        startedAt: '2026-12-07T09:00:00Z',
        finishedAt: '2026-12-07T09:40:00Z',
        exercises: [
          {
            id: randomUUID(),
            exerciseId: globalExerciseId,
            nameSnapshot: 'Agachamento',
            position: 1,
            sets: [{ id: randomUUID(), position: 1, type: 'WORK', reps: 8, loadKg: 60 }],
          },
        ],
      })
      .expect(201);

    expect(submit1.body.workoutNameSnapshot).toBe('Treino A v1');
    expect(submit1.body.routineRevision).toBe(1);
    expect(submit1.body.planUpdateAvailable).toBe(true);
    expect(submit1.body.currentRoutineRevision).toBe(2);

    // Verify trainer A sees student's session before ending link
    const beforeEnd = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/workout-sessions`)
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .expect(200);
    expect(beforeEnd.body.items).toHaveLength(1);

    // Verify exercise history & lastLoad
    const historyRes = await request(app.getHttpServer())
      .get(`/v1/me/exercises/${globalExerciseId}/history`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(historyRes.body.lastLoad.loadKg).toBe(60);

    // End link
    await request(app.getHttpServer())
      .delete(`/v1/students/${student.id}/link`)
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .expect(200);

    // Trainer A loses access immediately
    await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/workout-sessions`)
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .expect(404);

    // Student retains their recorded sessions, but trainer-authored routine is unavailable
    await request(app.getHttpServer())
      .get(`/v1/me/workout-sessions/${session1Id}`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/v1/routines/${routineId}`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(404);

    // Submitting a new offline session for ended trainer-authored workout returns recoverable 403 LINK_REVOKED
    const offlineAfterRevoke = await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: randomUUID(),
        workoutId,
        routineRevision: 2,
        workoutNameSnapshot: 'Treino A v2',
        startedAt: '2026-12-07T11:00:00Z',
        finishedAt: '2026-12-07T11:30:00Z',
        exercises: [
          {
            id: randomUUID(),
            exerciseId: globalExerciseId,
            nameSnapshot: 'Agachamento',
            position: 1,
            sets: [{ id: randomUUID(), position: 1, type: 'WORK', reps: 12, loadKg: 70 }],
          },
        ],
      })
      .expect(403);
    expect(offlineAfterRevoke.body.error.code).toBe('LINK_REVOKED');
  });

  it('Test 4: Concurrent routine edits with same baseRevision yield one 200 and one 409', async () => {
    const owner = await registerUser('Routine Owner', 'ro4', ['TRAINEE']);
    const created = await request(app.getHttpServer())
      .post('/v1/me/routines')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Rotina Concorrente', workouts: [] })
      .expect(201);

    const routineId = created.body.id as string;
    const payloadA = { baseRevision: 1, name: 'Edicao A', workouts: [] };
    const payloadB = { baseRevision: 1, name: 'Edicao B', workouts: [] };

    const [resA, resB] = await Promise.all([
      request(app.getHttpServer())
        .put(`/v1/routines/${routineId}`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send(payloadA),
      request(app.getHttpServer())
        .put(`/v1/routines/${routineId}`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send(payloadB),
    ]);

    const sorted = [resA, resB].sort((x, y) => x.status - y.status);
    expect(sorted[0].status).toBe(200);
    expect(sorted[0].body.revision).toBe(2);
    expect(sorted[1].status).toBe(409);
    expect(sorted[1].body.error.code).toBe('ROUTINE_REVISION_CONFLICT');
    expect(sorted[1].body.error.details.currentRevision).toBe(2);
  });

  it('Test 5 & 6: Concurrent identical session submissions create one row; replay=200; mismatch/cross-user=409', async () => {
    const user = await registerUser('Sync User', 'sync5', ['TRAINEE']);
    const otherUser = await registerUser('Other User', 'other5', ['TRAINEE']);

    const routine = await request(app.getHttpServer())
      .post('/v1/me/routines')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        name: 'Rotina Sync',
        workouts: [
          {
            name: 'Treino Sync',
            position: 1,
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 10 }],
              },
            ],
          },
        ],
      })
      .expect(201);

    const workoutId = routine.body.workouts[0].id as string;
    const sessionId = randomUUID();
    const sessionExId = randomUUID();
    const sessionSetId = randomUUID();

    const payload = {
      id: sessionId,
      workoutId,
      routineRevision: 1,
      workoutNameSnapshot: 'Treino Sync',
      startedAt: '2026-12-07T08:00:00Z',
      finishedAt: '2026-12-07T08:30:00Z',
      feedback: 'Concluído',
      exercises: [
        {
          id: sessionExId,
          exerciseId: globalExerciseId,
          nameSnapshot: 'Agachamento',
          position: 1,
          sets: [{ id: sessionSetId, position: 1, type: 'WORK', reps: 10, loadKg: 80 }],
        },
      ],
    };

    // Concurrent identical requests
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/v1/me/workout-sessions')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send(payload),
      request(app.getHttpServer())
        .post('/v1/me/workout-sessions')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send(payload),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([200, 201]);

    const dbCount = await prisma.workoutSession.count({ where: { id: sessionId } });
    expect(dbCount).toBe(1);

    // Exact replay returns 200
    await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(payload)
      .expect(200);

    // Same ID with modified payload returns 409 IDEMPOTENCY_CONFLICT
    const modifiedPayload = {
      ...payload,
      exercises: [
        {
          ...payload.exercises[0],
          sets: [{ id: sessionSetId, position: 1, type: 'WORK', reps: 12, loadKg: 85 }],
        },
      ],
    };
    const conflict = await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(modifiedPayload)
      .expect(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');

    // Cross-user submission with same ID returns 409 without leaking original session
    const crossUser = await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${otherUser.accessToken}`)
      .send(payload)
      .expect(409);
    expect(crossUser.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(crossUser.body.exercises).toBeUndefined();
  });

  it('Test 8: Public share links expose minimal projection only and reject invalid/expired/revoked links', async () => {
    const owner = await registerUser('Share Owner', 'share8', ['TRAINEE']);
    const upload = await request(app.getHttpServer())
      .post('/v1/media')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .attach('file', VALID_PNG, 'demonstration.png')
      .expect(201);
    const exercise = await request(app.getHttpServer())
      .post('/v1/exercises')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Flexão de Demonstração', category: 'chest', exerciseType: 'REPS', mediaIds: [upload.body.id] })
      .expect(201);
    const found = await request(app.getHttpServer())
      .get('/v1/exercises?q=flexao%20de%20demonstracao')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(found.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: exercise.body.id })]));
    const routine = await request(app.getHttpServer())
      .post('/v1/me/routines')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: 'Rotina Compartilhada',
        workouts: [
          {
            name: 'Treino Público',
            position: 1,
            exercises: [
              {
                exerciseId: exercise.body.id,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 10, targetLoadKg: 40 }],
              },
            ],
          },
        ],
      })
      .expect(201);

    const routineId = routine.body.id as string;

    const share = await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/share-links`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({})
      .expect(201);

    const pub = await request(app.getHttpServer())
      .get(`/v1/public/routines/${share.body.token}`)
      .expect(200);

    expect(pub.headers['referrer-policy']).toBe('no-referrer');
    expect(pub.body.routineName).toBe('Rotina Compartilhada');
    expect(pub.body.authorId).toBeUndefined();
    expect(pub.body.traineeId).toBeUndefined();
    expect(JSON.stringify(pub.body)).not.toContain(owner.id);
    expect(JSON.stringify(pub.body)).not.toContain(owner.email);

    const media = pub.body.workouts[0].exercises[0].media;
    expect(media).toEqual([expect.objectContaining({ kind: 'IMAGE', thumbnailUrl: null })]);
    const signed = new URL(media[0].url, 'http://localhost');
    await request(app.getHttpServer())
      .get(signed.pathname + signed.search)
      .expect('Content-Type', /image\/png/)
      .expect(200);
    signed.searchParams.set('sig', 'invalid-signature');
    await request(app.getHttpServer()).get(signed.pathname + signed.search).expect(404);

    // Revoke link
    await request(app.getHttpServer())
      .delete(`/v1/routines/${routineId}/share-links/${share.body.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/v1/public/routines/${share.body.token}`)
      .expect(404);

    // Invalid token
    await request(app.getHttpServer())
      .get('/v1/public/routines/non-existent-share-token-000000')
      .expect(404);

    // Expired token
    const expiredShareToken = `expired-share-${randomUUID()}`;
    await prisma.shareLink.create({
      data: {
        routineId,
        tokenHash: sha256Hex(expiredShareToken),
        expiresAt: new Date(Date.now() - 60_000),
        createdBy: owner.id,
      },
    });
    await request(app.getHttpServer())
      .get(`/v1/public/routines/${expiredShareToken}`)
      .expect(404);
  });

  it('Test 9: Media upload rejects invalid content, oversized files, and traversal names; enforces private media authorization', async () => {
    const owner = await registerUser('Media Owner', 'media9', ['PERSONAL']);
    const linkedStudent = await registerUser('Linked Student', 'mstudent9', ['TRAINEE']);
    const stranger = await registerUser('Stranger', 'stranger9', ['TRAINEE']);

    // Reject fake PNG (invalid magic bytes)
    await request(app.getHttpServer())
      .post('/v1/media')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .attach('file', Buffer.from('<?php echo "evil"; ?>'), {
        filename: 'evil.png',
        contentType: 'image/png',
      })
      .expect(400);

    // Reject unsupported extension even with valid PNG bytes
    await request(app.getHttpServer())
      .post('/v1/media')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .attach('file', VALID_PNG, {
        filename: 'evil.svg',
        contentType: 'image/svg+xml',
      })
      .expect(400);

    // Reject path traversal attempt on media read endpoint
    await request(app.getHttpServer())
      .get('/v1/media/..%2F..%2Fetc%2Fpasswd')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(400);

    // Reject oversized file (> 100 KB configured in test)
    const oversized = Buffer.concat([VALID_PNG, Buffer.alloc(120 * 1024, 0x00)]);
    await request(app.getHttpServer())
      .post('/v1/media')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .attach('file', oversized, {
        filename: 'big.png',
        contentType: 'image/png',
      })
      .expect(413);

    // Valid upload succeeds
    const uploaded = await request(app.getHttpServer())
      .post('/v1/media')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .field('source', 'coach_demo')
      .field('license', 'proprietary')
      .attach('file', VALID_PNG, {
        filename: 'demo.png',
        contentType: 'image/png',
      })
      .expect(201);

    const mediaId = uploaded.body.id as string;

    // Owner can read private media
    const ownerRead = await request(app.getHttpServer())
      .get(`/v1/media/${mediaId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect(ownerRead.headers['x-content-type-options']).toBe('nosniff');

    // Stranger gets 404
    await request(app.getHttpServer())
      .get(`/v1/media/${mediaId}`)
      .set('Authorization', `Bearer ${stranger.accessToken}`)
      .expect(404);

    // Link student and assign private exercise with that media in student's routine -> student can read
    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${linkedStudent.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    const privateExercise = await request(app.getHttpServer())
      .post('/v1/exercises')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: 'Exercício Privado com Mídia',
        category: 'core',
        exerciseType: 'TIME',
        mediaIds: [mediaId],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/v1/students/${linkedStudent.id}/routines`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: 'Rotina com Mídia',
        workouts: [
          {
            name: 'Treino Mídia',
            position: 1,
            exercises: [
              {
                exerciseId: privateExercise.body.id,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetSeconds: 45 }],
              },
            ],
          },
        ],
      })
      .expect(201);

    await request(app.getHttpServer())
      .get(`/v1/media/${mediaId}`)
      .set('Authorization', `Bearer ${linkedStudent.accessToken}`)
      .expect(200);

    // Signed URL works without Bearer; invalid/expired signatures return 404
    const signed = await request(app.getHttpServer())
      .post(`/v1/media/${mediaId}/signed-url`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(201);

    expect(signed.body.path).toContain(`/v1/public/media/${mediaId}?exp=`);
    expect(signed.body.expiresAt).toBeDefined();

    await request(app.getHttpServer()).get(signed.body.path).expect(200);

    await request(app.getHttpServer())
      .get(`/v1/public/media/${mediaId}?exp=${Math.floor(Date.now() / 1000) + 300}&sig=invalid`)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/v1/media/${mediaId}/signed-url`)
      .set('Authorization', `Bearer ${stranger.accessToken}`)
      .expect(404);
  });

  it('Test 10: Phase 0 — muscles, trainers on accept, hide DRAFT from student', async () => {
    const trainer = await registerUser('Phase0 Trainer', 'pt0', ['PERSONAL']);
    const student = await registerUser('Phase0 Student', 'st0', ['TRAINEE']);

    const muscles = await request(app.getHttpServer())
      .get('/v1/muscles')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    expect(Array.isArray(muscles.body.items)).toBe(true);
    expect(muscles.body.items.length).toBeGreaterThan(0);
    expect(muscles.body.items[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        name: expect.any(String),
        slug: expect.any(String),
      }),
    );

    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(201);

    const accepted = await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    expect(accepted.body.trainer).toEqual({
      id: trainer.id,
      name: 'Phase0 Trainer',
      avatar: null,
    });

    const trainers = await request(app.getHttpServer())
      .get('/v1/me/trainers')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);

    expect(trainers.body.items).toEqual([
      expect.objectContaining({
        trainerId: trainer.id,
        name: 'Phase0 Trainer',
        linkId: accepted.body.linkId,
      }),
    ]);

    const draft = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Rascunho oculto',
        workouts: [
          {
            name: 'A',
            position: 1,
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 8 }],
              },
            ],
          },
        ],
      })
      .expect(201);

    expect(draft.body.status).toBe('DRAFT');

    await request(app.getHttpServer())
      .get(`/v1/routines/${draft.body.id}`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(404);

    const studentRoutines = await request(app.getHttpServer())
      .get('/v1/me/routines')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);

    expect(studentRoutines.body.items.find((r: { id: string }) => r.id === draft.body.id)).toBeUndefined();

    await request(app.getHttpServer())
      .get(`/v1/routines/${draft.body.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/v1/routines/${draft.body.id}/activate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/v1/routines/${draft.body.id}`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
  });

  it('Test 11: Phase 1 — lastWorkoutAt, copy/templates, upsert preserves workoutId', async () => {
    const trainer = await registerUser('Phase1 Trainer', 'pt1', ['PERSONAL']);
    const student = await registerUser('Phase1 Student', 'st1', ['TRAINEE']);

    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    const studentsBefore = await request(app.getHttpServer())
      .get('/v1/students')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    const studentItem = studentsBefore.body.items.find(
      (i: { studentId: string }) => i.studentId === student.id,
    );
    expect(studentItem.lastWorkoutAt).toBeNull();
    expect(studentItem.daysSinceLastWorkout).toBeNull();

    const created = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Plano Fase 1',
        workouts: [
          {
            name: 'Treino A',
            position: 1,
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 10, targetLoadKg: 50 }],
              },
            ],
          },
        ],
      })
      .expect(201);

    expect(created.body.kind).toBe('ASSIGNED');
    const routineId = created.body.id as string;
    const workoutId = created.body.workouts[0].id as string;
    const workoutExerciseId = created.body.workouts[0].exercises[0].id as string;
    const plannedSetId = created.body.workouts[0].exercises[0].plannedSets[0].id as string;

    await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/activate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    const asTemplate = await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/copy`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ asTemplate: true, name: 'Modelo Hipertrofia' })
      .expect(201);
    expect(asTemplate.body.kind).toBe('TEMPLATE');
    expect(asTemplate.body.traineeId).toBe(trainer.id);
    expect(asTemplate.body.workouts[0].id).not.toBe(workoutId);

    const templates = await request(app.getHttpServer())
      .get('/v1/me/routine-templates')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    const listed = templates.body.items.find((t: { id: string }) => t.id === asTemplate.body.id);
    expect(listed).toBeTruthy();
    expect(listed.name).toBe('Modelo Hipertrofia');
    expect(typeof listed.workoutCount).toBe('number');
    expect(listed.workoutCount).toBeGreaterThanOrEqual(1);
    expect(typeof listed.estimatedDurationMinutes).toBe('number');
    expect(asTemplate.body.estimatedDurationMinutes).toBe(listed.estimatedDurationMinutes);
    expect(asTemplate.body.workouts[0].estimatedDurationMinutes).toBeGreaterThan(0);

    const renamed = await request(app.getHttpServer())
      .patch(`/v1/routine-templates/${asTemplate.body.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ name: 'Modelo Hipertrofia v2' })
      .expect(200);
    expect(renamed.body.name).toBe('Modelo Hipertrofia v2');
    expect(renamed.body.estimatedDurationMinutes).toBe(listed.estimatedDurationMinutes);

    const otherTrainer = await registerUser('Other Trainer Templates', 'otpl', ['PERSONAL']);
    await request(app.getHttpServer())
      .patch(`/v1/routine-templates/${asTemplate.body.id}`)
      .set('Authorization', `Bearer ${otherTrainer.accessToken}`)
      .send({ name: 'Hack' })
      .expect(404);
    await request(app.getHttpServer())
      .delete(`/v1/routine-templates/${asTemplate.body.id}`)
      .set('Authorization', `Bearer ${otherTrainer.accessToken}`)
      .expect(404);

    const applied = await request(app.getHttpServer())
      .post(`/v1/routine-templates/${asTemplate.body.id}/apply`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ traineeId: student.id, name: 'Aplicado do modelo' })
      .expect(201);
    expect(applied.body.kind).toBe('ASSIGNED');
    expect(applied.body.status).toBe('DRAFT');
    expect(applied.body.traineeId).toBe(student.id);
    expect(applied.body.estimatedDurationMinutes).toBe(asTemplate.body.estimatedDurationMinutes);

    const deleted = await request(app.getHttpServer())
      .delete(`/v1/routine-templates/${asTemplate.body.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(deleted.body).toEqual({ deleted: true, id: asTemplate.body.id });

    const templatesAfterDelete = await request(app.getHttpServer())
      .get('/v1/me/routine-templates')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(
      templatesAfterDelete.body.items.some((t: { id: string }) => t.id === asTemplate.body.id),
    ).toBe(false);

    // Applied student plan survives template deletion
    const appliedStillThere = await request(app.getHttpServer())
      .get(`/v1/routines/${applied.body.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(appliedStillThere.body.name).toBe('Aplicado do modelo');
    expect(appliedStillThere.body.kind).toBe('ASSIGNED');

    const updated = await request(app.getHttpServer())
      .put(`/v1/routines/${routineId}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        baseRevision: 1,
        name: 'Plano Fase 1 editado',
        workouts: [
          {
            id: workoutId,
            name: 'Treino A editado',
            position: 1,
            exercises: [
              {
                id: workoutExerciseId,
                exerciseId: globalExerciseId,
                position: 1,
                notes: 'Manter histórico',
                plannedSets: [
                  {
                    id: plannedSetId,
                    position: 1,
                    type: 'WORK',
                    targetReps: 12,
                    targetLoadKg: 55,
                    restSeconds: 150,
                  },
                ],
              },
            ],
          },
        ],
      })
      .expect(200);

    expect(updated.body.workouts[0].id).toBe(workoutId);
    expect(updated.body.workouts[0].exercises[0].id).toBe(workoutExerciseId);
    expect(updated.body.workouts[0].exercises[0].plannedSets[0].id).toBe(plannedSetId);
    expect(updated.body.workouts[0].exercises[0].plannedSets[0].restSeconds).toBe(150);
    expect(updated.body.revision).toBe(2);

    await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: randomUUID(),
        workoutId,
        routineRevision: 2,
        workoutNameSnapshot: 'Treino A editado',
        startedAt: '2026-12-08T10:00:00Z',
        finishedAt: '2026-12-08T10:40:00Z',
        exercises: [
          {
            id: randomUUID(),
            exerciseId: globalExerciseId,
            nameSnapshot: 'Agachamento',
            position: 1,
            sets: [
              {
                id: randomUUID(),
                plannedSetId,
                position: 1,
                type: 'WORK',
                reps: 12,
                loadKg: 55,
              },
            ],
          },
        ],
      })
      .expect(201);

    const session = await prisma.workoutSession.findFirst({
      where: { traineeId: student.id, workoutId },
      select: { workoutId: true, finishedAt: true },
    });
    expect(session?.workoutId).toBe(workoutId);

    const studentsAfter = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(studentsAfter.body.lastWorkoutAt).toBe(session!.finishedAt.toISOString());
    expect(typeof studentsAfter.body.daysSinceLastWorkout).toBe('number');
  });

  it('Test 12: Phase 2 — notes/DROP, videoUrl, PATCH session, WORKOUT_UNAVAILABLE', async () => {
    const trainee = await registerUser('Phase2 Trainee', 'p2t', ['TRAINEE']);

    const withVideo = await request(app.getHttpServer())
      .post('/v1/exercises')
      .set('Authorization', `Bearer ${trainee.accessToken}`)
      .send({
        name: 'Remada Unilateral',
        category: 'back',
        exerciseType: 'REPS',
        videoUrl: 'https://cdn.example.com/remada.mp4',
      })
      .expect(201);
    expect(withVideo.body.videoUrl).toBe('https://cdn.example.com/remada.mp4');
    const exerciseId = withVideo.body.id as string;

    await request(app.getHttpServer())
      .post('/v1/exercises')
      .set('Authorization', `Bearer ${trainee.accessToken}`)
      .send({
        name: 'Invalido',
        category: 'back',
        exerciseType: 'REPS',
        videoUrl: 'http://insecure.example.com/x.mp4',
      })
      .expect(400);

    const routine = await request(app.getHttpServer())
      .post('/v1/me/routines')
      .set('Authorization', `Bearer ${trainee.accessToken}`)
      .send({
        name: 'Plano Fase 2',
        workouts: [
          {
            name: 'Treino B',
            position: 1,
            exercises: [
              {
                exerciseId,
                position: 1,
                plannedSets: [
                  { position: 1, type: 'WORK', targetReps: 10, targetLoadKg: 40 },
                  { position: 2, type: 'DROP', targetReps: 8, targetLoadKg: 30 },
                ],
              },
            ],
          },
        ],
      })
      .expect(201);

    const routineId = routine.body.id as string;
    const workoutId = routine.body.workouts[0].id as string;
    expect(routine.body.workouts[0].exercises[0].plannedSets[1].type).toBe('DROP');

    await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/activate`)
      .set('Authorization', `Bearer ${trainee.accessToken}`)
      .expect(200);

    const offline = await request(app.getHttpServer())
      .get(`/v1/me/workouts/${workoutId}/offline-package`)
      .set('Authorization', `Bearer ${trainee.accessToken}`)
      .expect(200);
    expect(offline.body.workout.exercises[0].exercise.videoUrl).toBe(
      'https://cdn.example.com/remada.mp4',
    );

    const sessionId = randomUUID();
    const submitted = await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${trainee.accessToken}`)
      .send({
        id: sessionId,
        workoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'Treino B',
        startedAt: '2026-12-08T11:00:00Z',
        finishedAt: '2026-12-08T11:40:00Z',
        exercises: [
          {
            id: randomUUID(),
            exerciseId,
            nameSnapshot: 'Remada Unilateral',
            position: 1,
            sets: [
              {
                id: randomUUID(),
                position: 1,
                type: 'WORK',
                reps: 10,
                loadKg: 40,
                notes: 'boa forma',
              },
              {
                id: randomUUID(),
                position: 2,
                type: 'DROP',
                reps: 8,
                loadKg: 30,
                notes: 'drop até a falha',
              },
            ],
          },
        ],
      })
      .expect(201);

    expect(submitted.body.editedAt).toBeNull();
    expect(submitted.body.exercises[0].sets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'WORK', notes: 'boa forma' }),
        expect.objectContaining({ type: 'DROP', notes: 'drop até a falha' }),
      ]),
    );

    const patched = await request(app.getHttpServer())
      .patch(`/v1/me/workout-sessions/${sessionId}`)
      .set('Authorization', `Bearer ${trainee.accessToken}`)
      .send({
        finishedAt: '2026-12-08T11:50:00Z',
        feedback: 'ajuste de horário',
      })
      .expect(200);
    expect(patched.body.finishedAt).toBe('2026-12-08T11:50:00.000Z');
    expect(patched.body.feedback).toBe('ajuste de horário');
    expect(patched.body.editedAt).toBeTruthy();

    const history = await request(app.getHttpServer())
      .get(`/v1/me/exercises/${exerciseId}/history`)
      .set('Authorization', `Bearer ${trainee.accessToken}`)
      .expect(200);
    expect(history.body.items[0].sets.some((s: { type: string }) => s.type === 'DROP')).toBe(true);
    expect(history.body.items[0].sets.some((s: { notes: string | null }) => s.notes === 'drop até a falha')).toBe(
      true,
    );

    // Posição diferente evita reuse por position no upsert; o treino antigo é deletado.
    await request(app.getHttpServer())
      .put(`/v1/routines/${routineId}`)
      .set('Authorization', `Bearer ${trainee.accessToken}`)
      .send({
        baseRevision: 1,
        name: 'Plano Fase 2 sem treino antigo',
        workouts: [
          {
            name: 'Treino C novo',
            position: 2,
            exercises: [
              {
                exerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 8, targetLoadKg: 35 }],
              },
            ],
          },
        ],
      })
      .expect(200);

    const gone = await prisma.workout.findUnique({ where: { id: workoutId }, select: { id: true } });
    expect(gone).toBeNull();

    const unavailable = await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${trainee.accessToken}`)
      .send({
        id: randomUUID(),
        workoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'Treino B',
        startedAt: '2026-12-08T12:00:00Z',
        finishedAt: '2026-12-08T12:30:00Z',
        exercises: [
          {
            id: randomUUID(),
            exerciseId,
            nameSnapshot: 'Remada Unilateral',
            position: 1,
            sets: [{ id: randomUUID(), position: 1, type: 'WORK', reps: 8, loadKg: 35 }],
          },
        ],
      })
      .expect(404);
    expect(unavailable.body.error.code).toBe('WORKOUT_UNAVAILABLE');
  });

  it('Test 13: Phase 3 — invitation email/resend and DELETE /me soft-delete', async () => {
    const trainer = await registerUser('Phase3 Trainer', 'p3pt', ['PERSONAL']);
    const student = await registerUser('Phase3 Student', 'p3st', ['TRAINEE']);

    const invited = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        email: student.email,
        expiresInHours: 48,
        name: 'Marina Costa',
        goal: 'HYPERTROPHY',
      })
      .expect(201);

    expect(invited.body.inviteeEmail).toBe(student.email);
    expect(invited.body.emailDeliveryStatus).toBe('SENT');
    expect(invited.body.lastEmailSentAt).toBeTruthy();
    expect(typeof invited.body.token).toBe('string');
    const invitationId = invited.body.id as string;
    const firstToken = invited.body.token as string;

    const students = await request(app.getHttpServer())
      .get('/v1/students')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    const pending = students.body.pendingInvitations.find((i: { id: string }) => i.id === invitationId);
    expect(pending.emailDeliveryStatus).toBe('SENT');
    expect(pending.inviteeEmail).toBe(student.email);
    expect(pending.name).toBe('Marina Costa');
    expect(pending.goal).toBe('HYPERTROPHY');
    expect(pending.status).toBe('PENDING');
    expect(pending.createdAt).toBeTruthy();
    expect(pending.expiresAt).toBeTruthy();

    const resent = await request(app.getHttpServer())
      .post(`/v1/invitations/${invitationId}/resend`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(200);
    expect(resent.body.token).not.toBe(firstToken);
    expect(resent.body.emailDeliveryStatus).toBe('SENT');

    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: firstToken })
      .expect(404);

    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: resent.body.token })
      .expect(200);

    const skipped = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(201);
    expect(skipped.body.emailDeliveryStatus).toBe('SKIPPED');
    expect(skipped.body.inviteeEmail).toBeNull();

    await request(app.getHttpServer())
      .post(`/v1/invitations/${skipped.body.id}/resend`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(400);

    const deleted = await request(app.getHttpServer())
      .delete('/v1/me')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ confirmEmail: student.email.toUpperCase() })
      .expect(200);
    expect(deleted.body.deleted).toBe(true);

    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: student.email, password: student.password })
      .expect(401);

    const dbUser = await prisma.user.findUnique({
      where: { id: student.id },
      select: { status: true, email: true, name: true },
    });
    expect(dbUser?.status).toBe('DISABLED');
    expect(dbUser?.email).toBe(`deleted+${student.id}@deleted.invalid`);
    expect(dbUser?.name).toBe('Conta excluída');

    const link = await prisma.trainerStudentLink.findFirst({
      where: { trainerId: trainer.id, studentId: student.id },
      select: { status: true },
    });
    expect(link?.status).toBe('ENDED');

    await request(app.getHttpServer())
      .delete('/v1/me')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ confirmEmail: 'outro@example.com' })
      .expect(400);
  });

  it('limits chat attachment access to both participants and revokes signed URLs after deletion', async () => {
    const trainer = await registerUser('Attachment Trainer', 'chat-media-trainer', ['PERSONAL']);
    const student = await registerUser('Attachment Student', 'chat-media-student', ['TRAINEE']);
    const outsider = await registerUser('Attachment Outsider', 'chat-media-outsider', ['TRAINEE']);
    const trainerAuth = `Bearer ${trainer.accessToken}`;
    const studentAuth = `Bearer ${student.accessToken}`;
    const { body: invitation } = await request(app.getHttpServer())
      .post('/v1/invitations').set('Authorization', trainerAuth).send({}).expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept').set('Authorization', studentAuth)
      .send({ token: invitation.token }).expect(200);
    const { body: thread } = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/chat/thread`).set('Authorization', trainerAuth).expect(201);
    const messagesPath = `/v1/chat/threads/${thread.id}/messages`;
    const { body: uploaded } = await request(app.getHttpServer())
      .post('/v1/media').set('Authorization', trainerAuth).field('purpose', 'CHAT')
      .attach('file', VALID_PNG, 'chat-image.png').expect(201);
    expect(uploaded).toMatchObject({ width: 1, height: 1, durationSeconds: null });

    const { body: library } = await request(app.getHttpServer())
      .get('/v1/me/media').set('Authorization', trainerAuth).expect(200);
    expect(library.items.some((item: { id: string }) => item.id === uploaded.id)).toBe(false);

    const signedPath = `/v1/media/${uploaded.id}/signed-url`;
    await request(app.getHttpServer()).post(signedPath).set('Authorization', studentAuth).expect(404);
    const { body: sent } = await request(app.getHttpServer())
      .post(messagesPath).set('Authorization', trainerAuth)
      .send({ attachments: [{ mediaId: uploaded.id }] }).expect(201);
    expect(sent).toMatchObject({
      body: '', deletedAt: null,
      attachments: [{ mediaId: uploaded.id, kind: 'IMAGE', width: 1, height: 1 }],
    });
    await request(app.getHttpServer())
      .post(messagesPath).set('Authorization', trainerAuth)
      .send({ attachments: [{ mediaId: uploaded.id }] }).expect(400);
    await request(app.getHttpServer()).post(signedPath).set('Authorization', studentAuth).expect(201);
    await request(app.getHttpServer()).post(signedPath)
      .set('Authorization', `Bearer ${outsider.accessToken}`).expect(404);

    const signedUrl = new URL(sent.attachments[0].url, 'http://localhost');
    const publicPath = signedUrl.pathname + signedUrl.search;
    await request(app.getHttpServer()).get(publicPath).expect(200);
    const deletePath = `${messagesPath}/${sent.id}`;
    await request(app.getHttpServer()).delete(deletePath).set('Authorization', studentAuth).expect(404);
    await request(app.getHttpServer()).delete(deletePath).set('Authorization', trainerAuth).expect(200, { deleted: true });
    await request(app.getHttpServer()).get(publicPath).expect(404);
    const { body: page } = await request(app.getHttpServer())
      .get(messagesPath).set('Authorization', studentAuth).expect(200);
    expect(page.items[0]).toMatchObject({ body: '', deletedAt: expect.any(String), attachments: [] });
  });

  it('Test 14: Phase 4 — load evolution, push outbox, chat, health metrics, media list', async () => {
    const trainer = await registerUser('Phase4 Trainer', 'p4pt', ['PERSONAL']);
    const student = await registerUser('Phase4 Student', 'p4st', ['TRAINEE']);

    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    const device = await request(app.getHttpServer())
      .post('/v1/me/device-tokens')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ platform: 'ANDROID', token: `tok-${randomUUID()}`, appVersion: '1.0.0' })
      .expect(201);
    expect(device.body.id).toBeTruthy();

    const routine = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Plano Fase 4',
        workouts: [
          {
            name: 'Treino F4',
            position: 1,
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 8, targetLoadKg: 80 }],
              },
            ],
          },
        ],
      })
      .expect(201);
    const routineId = routine.body.id as string;
    const workoutId = routine.body.workouts[0].id as string;

    await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/activate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    const studentOutbox = await prisma.outboxNotification.findFirst({
      where: { userId: student.id, type: 'ROUTINE_ASSIGNED_OR_ACTIVATED' },
    });
    expect(studentOutbox).toBeTruthy();

    const sessionId = randomUUID();
    await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: sessionId,
        workoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'Treino F4',
        startedAt: '2026-12-01T18:00:00Z',
        finishedAt: '2026-12-01T18:40:00Z',
        exercises: [
          {
            id: randomUUID(),
            exerciseId: globalExerciseId,
            nameSnapshot: 'Agachamento',
            position: 1,
            sets: [
              { id: randomUUID(), position: 1, type: 'WORK', reps: 8, loadKg: 80 },
              { id: randomUUID(), position: 2, type: 'DROP', reps: 10, loadKg: 60 },
            ],
          },
        ],
      })
      .expect(201);

    const trainerOutbox = await prisma.outboxNotification.findFirst({
      where: { userId: trainer.id, type: 'WORKOUT_SESSION_COMPLETED' },
    });
    expect(trainerOutbox).toBeTruthy();

    const evolution = await request(app.getHttpServer())
      .get(`/v1/me/exercises/${globalExerciseId}/load-evolution`)
      .query({ from: '2026-11-01T00:00:00.000Z', to: '2026-12-31T23:59:59.000Z', bucket: 'session' })
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(evolution.body.unit).toBe('kg');
    expect(evolution.body.points.length).toBeGreaterThanOrEqual(1);
    expect(evolution.body.points[0].bestLoadKg).toBe(80);

    await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/exercises/${globalExerciseId}/load-evolution`)
      .query({ from: '2026-11-01T00:00:00.000Z', to: '2026-12-31T23:59:59.000Z' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    const thread = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/chat/thread`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(201);
    const studentThread = await request(app.getHttpServer())
      .post(`/v1/me/trainers/${trainer.id}/chat/thread`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(201);
    expect(studentThread.body.id).toBe(thread.body.id);

    const sent = await request(app.getHttpServer())
      .post(`/v1/chat/threads/${thread.body.id}/messages`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ body: 'Como foi o treino?' })
      .expect(201);
    expect(sent.body.body).toBe('Como foi o treino?');
    expect(sent.body.workoutSessionId).toBeNull();

    const studentReply = await request(app.getHttpServer())
      .post(`/v1/chat/threads/${thread.body.id}/messages`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ body: 'Foi bem, carga ok.' })
      .expect(201);
    expect(studentReply.body.body).toBe('Foi bem, carga ok.');
    expect(studentReply.body.workoutSessionId).toBeNull();

    const messages = await request(app.getHttpServer())
      .get(`/v1/chat/threads/${thread.body.id}/messages`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(messages.body.items.length).toBe(2);

    const studentThreadsBeforeRead = await request(app.getHttpServer())
      .get('/v1/me/chat/threads')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(studentThreadsBeforeRead.body.items[0].unreadCount).toBeGreaterThanOrEqual(1);

    const marked = await request(app.getHttpServer())
      .post(`/v1/chat/threads/${thread.body.id}/read`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(marked.body.marked).toBeGreaterThanOrEqual(1);

    const studentThreadsAfterRead = await request(app.getHttpServer())
      .get('/v1/me/chat/threads')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(studentThreadsAfterRead.body.items[0].unreadCount).toBe(0);

    const metricId = randomUUID();
    const metricId2 = randomUUID();
    const batch = await request(app.getHttpServer())
      .post('/v1/me/health-metrics/batch')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        samples: [
          {
            id: metricId,
            type: 'HEART_RATE',
            recordedAt: '2026-12-01T18:10:00.000Z',
            value: 140,
            unit: 'bpm',
            source: 'APPLE_HEALTH',
            sessionId,
            rawRef: `hk-${metricId}`,
          },
          {
            id: metricId2,
            type: 'HEART_RATE',
            recordedAt: '2026-12-01T18:20:00.000Z',
            value: 160,
            unit: 'bpm',
            source: 'APPLE_WATCH',
            sessionId,
            rawRef: `hk-${metricId2}`,
          },
        ],
      })
      .expect(201);
    expect(batch.body.created).toBe(2);

    const replay = await request(app.getHttpServer())
      .post('/v1/me/health-metrics/batch')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        samples: [
          {
            id: metricId,
            type: 'HEART_RATE',
            recordedAt: '2026-12-01T18:10:00.000Z',
            value: 140,
            unit: 'bpm',
            source: 'APPLE_HEALTH',
            sessionId,
            rawRef: `hk-${metricId}`,
          },
        ],
      })
      .expect(201);
    expect(replay.body.reused).toBe(1);

    const metrics = await request(app.getHttpServer())
      .get(`/v1/me/workout-sessions/${sessionId}/health-metrics`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(metrics.body.items).toHaveLength(2);

    const window = await request(app.getHttpServer())
      .get('/v1/me/health-metrics')
      .query({ from: '2026-11-01T00:00:00.000Z', to: '2026-12-31T23:59:59.000Z', type: 'HEART_RATE' })
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(window.body.items.length).toBeGreaterThanOrEqual(2);

    const trainerWindow = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/health-metrics`)
      .query({ from: '2026-11-01T00:00:00.000Z', to: '2026-12-31T23:59:59.000Z' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(trainerWindow.body.items.length).toBeGreaterThanOrEqual(2);

    const summary = await request(app.getHttpServer())
      .get(`/v1/me/workout-sessions/${sessionId}/health-metrics/summary`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(summary.body.sessionId).toBe(sessionId);
    expect(summary.body.byType[0].type).toBe('HEART_RATE');
    expect(summary.body.byType[0].min).toBe(140);
    expect(summary.body.byType[0].max).toBe(160);

    const trainerSummary = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/workout-sessions/${sessionId}/health-metrics/summary`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(trainerSummary.body.byType[0].avg).toBe(150);

    const ownedMedia = await request(app.getHttpServer())
      .get('/v1/me/media')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(Array.isArray(ownedMedia.body.items)).toBe(true);

    await request(app.getHttpServer())
      .delete(`/v1/me/device-tokens/${device.body.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
  });

  it('Test 13: Running workout — create, upsert, copy with segments', async () => {
    const trainer = await registerUser('Run Coach', 'run-coach', ['PERSONAL']);
    const student = await registerUser('Runner', 'runner', ['TRAINEE']);

    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    const created = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Plano Corrida VO2',
        workouts: [
          {
            name: 'VO2 5x1000',
            position: 1,
            modality: 'RUNNING',
            runType: 'INTERVAL',
            scheduledWeekday: 'TUESDAY',
            exercises: [],
            segments: [
              {
                position: 1,
                role: 'WARMUP',
                targetDurationSeconds: 600,
                targetPaceSecPerKmMin: 330,
                targetPaceSecPerKmMax: 360,
              },
              {
                position: 2,
                role: 'REPEAT_GROUP',
                repeatCount: 5,
                children: [
                  {
                    position: 1,
                    role: 'WORK',
                    targetDistanceMeters: 1000,
                    targetPaceSecPerKmMin: 230,
                    targetPaceSecPerKmMax: 240,
                  },
                  {
                    position: 2,
                    role: 'RECOVERY',
                    targetDurationSeconds: 120,
                  },
                ],
              },
              {
                position: 3,
                role: 'COOLDOWN',
                targetDurationSeconds: 600,
              },
            ],
          },
          {
            name: 'Easy 8k',
            position: 2,
            modality: 'RUNNING',
            runType: 'EASY',
            scheduledDate: '2026-12-20',
            exercises: [],
            segments: [
              {
                position: 1,
                role: 'WORK',
                targetDistanceMeters: 8000,
                targetPaceSecPerKmMin: 330,
                targetPaceSecPerKmMax: 360,
                notes: 'Ritmo conversacional',
              },
            ],
          },
        ],
      })
      .expect(201);

    expect(created.body.workouts).toHaveLength(2);
    expect(created.body.workouts[0].modality).toBe('RUNNING');
    expect(created.body.workouts[0].runType).toBe('INTERVAL');
    expect(created.body.workouts[0].exercises).toEqual([]);
    expect(created.body.workouts[0].segments).toHaveLength(3);
    expect(created.body.workouts[0].segments[1].role).toBe('REPEAT_GROUP');
    expect(created.body.workouts[0].segments[1].repeatCount).toBe(5);
    expect(created.body.workouts[0].segments[1].children).toHaveLength(2);
    expect(created.body.workouts[0].segments[1].children[0].targetDistanceMeters).toBe(1000);
    expect(created.body.workouts[0].scheduledWeekday).toBe('TUESDAY');
    expect(created.body.workouts[1].scheduledDate).toBe('2026-12-20');

    const routineId = created.body.id as string;
    const intervalWorkoutId = created.body.workouts[0].id as string;
    const warmupId = created.body.workouts[0].segments[0].id as string;
    const groupId = created.body.workouts[0].segments[1].id as string;
    const workChildId = created.body.workouts[0].segments[1].children[0].id as string;
    const recoveryChildId = created.body.workouts[0].segments[1].children[1].id as string;
    const cooldownId = created.body.workouts[0].segments[2].id as string;
    const easyWorkoutId = created.body.workouts[1].id as string;
    const easySegmentId = created.body.workouts[1].segments[0].id as string;

    const updated = await request(app.getHttpServer())
      .put(`/v1/routines/${routineId}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        baseRevision: 1,
        name: 'Plano Corrida VO2 editado',
        workouts: [
          {
            id: intervalWorkoutId,
            name: 'VO2 5x1000 editado',
            position: 1,
            modality: 'RUNNING',
            runType: 'INTERVAL',
            scheduledWeekday: 'WEDNESDAY',
            exercises: [],
            segments: [
              {
                id: warmupId,
                position: 1,
                role: 'WARMUP',
                targetDurationSeconds: 720,
                targetPaceSecPerKmMin: 330,
                targetPaceSecPerKmMax: 360,
              },
              {
                id: groupId,
                position: 2,
                role: 'REPEAT_GROUP',
                repeatCount: 6,
                children: [
                  {
                    id: workChildId,
                    position: 1,
                    role: 'WORK',
                    targetDistanceMeters: 1000,
                    targetPaceSecPerKmMin: 225,
                    targetPaceSecPerKmMax: 235,
                  },
                  {
                    id: recoveryChildId,
                    position: 2,
                    role: 'RECOVERY',
                    targetDurationSeconds: 90,
                  },
                ],
              },
              {
                id: cooldownId,
                position: 3,
                role: 'COOLDOWN',
                targetDurationSeconds: 600,
              },
            ],
          },
          {
            id: easyWorkoutId,
            name: 'Easy 8k',
            position: 2,
            modality: 'RUNNING',
            runType: 'EASY',
            scheduledDate: '2026-12-21',
            exercises: [],
            segments: [
              {
                id: easySegmentId,
                position: 1,
                role: 'WORK',
                targetDistanceMeters: 8000,
                targetPaceSecPerKmMin: 330,
                targetPaceSecPerKmMax: 360,
              },
            ],
          },
        ],
      })
      .expect(200);

    expect(updated.body.revision).toBe(2);
    expect(updated.body.workouts[0].id).toBe(intervalWorkoutId);
    expect(updated.body.workouts[0].segments[1].id).toBe(groupId);
    expect(updated.body.workouts[0].segments[1].repeatCount).toBe(6);
    expect(updated.body.workouts[0].segments[1].children[0].id).toBe(workChildId);
    expect(updated.body.workouts[0].segments[1].children[0].targetPaceSecPerKmMin).toBe(225);
    expect(updated.body.workouts[0].scheduledWeekday).toBe('WEDNESDAY');
    expect(updated.body.workouts[1].scheduledDate).toBe('2026-12-21');

    const copied = await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/copy`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ asTemplate: true, name: 'Modelo Corrida' })
      .expect(201);

    expect(copied.body.kind).toBe('TEMPLATE');
    expect(copied.body.workouts[0].id).not.toBe(intervalWorkoutId);
    expect(copied.body.workouts[0].modality).toBe('RUNNING');
    expect(copied.body.workouts[0].segments).toHaveLength(3);
    expect(copied.body.workouts[0].segments[1].children).toHaveLength(2);
    expect(copied.body.workouts[0].segments[1].repeatCount).toBe(6);

    await request(app.getHttpServer())
      .post(`/v1/routines/${routineId}/activate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    const available = await request(app.getHttpServer())
      .get('/v1/me/workouts')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);

    const intervalItem = available.body.items.find((w: { id: string }) => w.id === intervalWorkoutId);
    expect(intervalItem).toBeDefined();
    expect(intervalItem.modality).toBe('RUNNING');
    expect(intervalItem.runType).toBe('INTERVAL');
    expect(intervalItem.scheduledWeekday).toBe('WEDNESDAY');
    expect(intervalItem.exerciseCount).toBe(0);
    expect(intervalItem.segmentCount).toBe(3);

    const offline = await request(app.getHttpServer())
      .get(`/v1/me/workouts/${intervalWorkoutId}/offline-package`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);

    expect(offline.body.workout.modality).toBe('RUNNING');
    expect(offline.body.workout.scheduledWeekday).toBe('WEDNESDAY');
    expect(offline.body.workout.segments).toHaveLength(3);
    expect(offline.body.workout.segments[1].children[0].targetDistanceMeters).toBe(1000);

    await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Corrida inválida',
        workouts: [
          {
            name: 'Sem runType',
            position: 1,
            modality: 'RUNNING',
            exercises: [],
            segments: [{ position: 1, role: 'WORK', targetDistanceMeters: 5000 }],
          },
        ],
      })
      .expect(400);

    await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Corrida inválida agenda',
        workouts: [
          {
            name: 'Com data e dia',
            position: 1,
            modality: 'RUNNING',
            runType: 'EASY',
            scheduledDate: '2026-12-22',
            scheduledWeekday: 'THURSDAY',
            exercises: [],
            segments: [{ position: 1, role: 'WORK', targetDistanceMeters: 5000 }],
          },
        ],
      })
      .expect(400);
  });

  it('submits a manual run session idempotently and lists it for personal', async () => {
    const trainer = await registerUser('Personal Run', 'prun', ['PERSONAL']);
    const student = await registerUser('Trainee Run', 'trun', ['TRAINEE']);

    const invite = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(201);

    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: invite.body.token })
      .expect(200);

    const sessionId = randomUUID();
    const segmentId = randomUUID();
    const payload = {
      id: sessionId,
      source: 'MANUAL',
      workoutNameSnapshot: 'Corrida livre',
      startedAt: '2026-12-09T10:00:00.000Z',
      finishedAt: '2026-12-09T10:40:00.000Z',
      distanceMeters: 8000,
      movingSeconds: 2400,
      elapsedSeconds: 2500,
      avgPaceSecPerKm: 300,
      segments: [
        {
          id: segmentId,
          position: 1,
          kind: 'LAP',
          distanceMeters: 8000,
          durationSeconds: 2400,
          avgPaceSecPerKm: 300,
        },
      ],
    };

    const created = await request(app.getHttpServer())
      .post('/v1/me/run-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send(payload)
      .expect(201);

    expect(created.body.modality).toBe('RUNNING');
    expect(created.body.run.source).toBe('MANUAL');
    expect(created.body.run.distanceMeters).toBe(8000);

    await request(app.getHttpServer())
      .post('/v1/me/run-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send(payload)
      .expect(200);

    const listed = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/run-sessions`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    expect(listed.body.items).toHaveLength(1);
    expect(listed.body.items[0].source).toBe('MANUAL');
    expect(listed.body.items[0].distanceMeters).toBe(8000);

    const ownListed = await request(app.getHttpServer())
      .get('/v1/me/run-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(ownListed.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: payload.id,
          source: 'MANUAL',
          distanceMeters: 8000,
          movingSeconds: 2400,
          avgPaceSecPerKm: 300,
          executed: true,
        }),
      ]),
    );
    expect(ownListed.body.nextCursor).toBeNull();

    await request(app.getHttpServer())
      .get('/v1/me/integrations/strava')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(503);
  });

  it('Test 15: Trainer hybrid calendar — in-person classes + proposed workouts', async () => {
    const trainer = await registerUser('Calendar Coach', 'cal-coach', ['PERSONAL']);
    const student = await registerUser('Calendar Student', 'cal-student', ['TRAINEE']);
    const stranger = await registerUser('Stranger', 'cal-stranger', ['TRAINEE']);

    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    await request(app.getHttpServer())
      .post('/v1/me/in-person-classes')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        studentId: stranger.id,
        startsAt: '2026-12-09T17:00:00.000Z',
        endsAt: '2026-12-09T18:00:00.000Z',
      })
      .expect(404);

    const createdClass = await request(app.getHttpServer())
      .post('/v1/me/in-person-classes')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        studentId: student.id,
        startsAt: '2026-12-09T17:00:00.000Z',
        endsAt: '2026-12-09T18:00:00.000Z',
        title: 'Aula presencial',
        location: 'Studio A',
      })
      .expect(201);

    expect(createdClass.body.status).toBe('SCHEDULED');
    expect(createdClass.body.student.id).toBe(student.id);
    expect(createdClass.body.title).toBe('Aula presencial');

    const classPath = `/v1/me/in-person-classes/${createdClass.body.id}`;
    await request(app.getHttpServer())
      .patch(classPath)
      .set('Authorization', `Bearer ${stranger.accessToken}`)
      .send({ location: 'Outro local' })
      .expect(404);
    await request(app.getHttpServer())
      .patch(classPath)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ status: 'COMPLETED' })
      .expect(403);
    await request(app.getHttpServer())
      .patch(classPath)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ location: 'Studio B' })
      .expect(200);

    const classNotices = await prisma.outboxNotification.findMany({
      where: { payload: { path: ['classId'], equals: createdClass.body.id } },
    });
    expect(classNotices).toHaveLength(2);
    expect(classNotices).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'CLASS_CREATED', userId: student.id }),
      expect.objectContaining({
        type: 'CLASS_UPDATED',
        userId: trainer.id,
        payload: expect.objectContaining({ traineeId: student.id, senderId: student.id }),
      }),
    ]));

    const patched = await request(app.getHttpServer())
      .patch(`/v1/me/in-person-classes/${createdClass.body.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ status: 'COMPLETED' })
      .expect(200);
    expect(patched.body.status).toBe('COMPLETED');

    const listed = await request(app.getHttpServer())
      .get('/v1/me/in-person-classes')
      .query({ from: '2026-12-01', to: '2026-12-31' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(listed.body.items.some((c: { id: string }) => c.id === createdClass.body.id)).toBe(true);

    const routine = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Plano calendário',
        workouts: [
          {
            name: 'Legs livre',
            position: 1,
            modality: 'STRENGTH',
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 10 }],
              },
            ],
          },
          {
            name: 'Push terça',
            position: 2,
            modality: 'STRENGTH',
            scheduledWeekday: 'TUESDAY',
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 8 }],
              },
            ],
          },
          {
            name: 'Easy 8k',
            position: 3,
            modality: 'RUNNING',
            runType: 'EASY',
            scheduledDate: '2026-12-10',
            exercises: [],
            segments: [
              {
                position: 1,
                role: 'WORK',
                targetDistanceMeters: 8000,
              },
            ],
          },
        ],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/v1/routines/${routine.body.id}/activate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    const calendar = await request(app.getHttpServer())
      .get('/v1/me/calendar')
      .query({ from: '2026-12-08', to: '2026-12-10' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    expect(calendar.body.timezone).toBeTruthy();
    expect(calendar.body.days).toHaveLength(3);

    const day09 = calendar.body.days.find((d: { date: string }) => d.date === '2026-12-09');
    expect(day09).toBeDefined();
    // 2026-12-09 is Wednesday in America/Sao_Paulo — weekday TUESDAY should not appear
    expect(
      day09.proposedWorkouts.some((w: { workoutName: string }) => w.workoutName === 'Push terça'),
    ).toBe(false);
    expect(
      day09.proposedWorkouts.some((w: { workoutName: string }) => w.workoutName === 'Legs livre'),
    ).toBe(false);
    expect(
      day09.inPersonClasses.some((c: { id: string }) => c.id === createdClass.body.id),
    ).toBe(true);

    const day08 = calendar.body.days.find((d: { date: string }) => d.date === '2026-12-08');
    expect(day08).toBeDefined();
    // 2026-12-08 is Tuesday
    expect(
      day08.proposedWorkouts.some(
        (w: { workoutName: string; scheduleSource: string }) =>
          w.workoutName === 'Push terça' && w.scheduleSource === 'WEEKDAY',
      ),
    ).toBe(true);

    const day10 = calendar.body.days.find((d: { date: string }) => d.date === '2026-12-10');
    expect(day10).toBeDefined();
    expect(
      day10.proposedWorkouts.some(
        (w: { workoutName: string; scheduleSource: string; modality: string }) =>
          w.workoutName === 'Easy 8k' && w.scheduleSource === 'DATE' && w.modality === 'RUNNING',
      ),
    ).toBe(true);

    await request(app.getHttpServer())
      .get('/v1/me/calendar')
      .query({ from: '2026-01-01', to: '2026-04-01' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(400);

    const cancelled = await request(app.getHttpServer())
      .delete(`/v1/me/in-person-classes/${createdClass.body.id}`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');

    const cancelledAgain = await request(app.getHttpServer())
      .delete(`/v1/me/in-person-classes/${createdClass.body.id}`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(cancelledAgain.body.status).toBe('CANCELLED');
    const cancellationNotices = await prisma.outboxNotification.findMany({
      where: { type: 'CLASS_CANCELLED', payload: { path: ['classId'], equals: createdClass.body.id } },
    });
    expect(cancellationNotices).toHaveLength(1);
    expect(cancellationNotices[0].userId).toBe(trainer.id);
  });

  it('Test 16: Quick-check workout completion for STRENGTH and RUNNING', async () => {
    const trainer = await registerUser('Done Coach', 'done-coach', ['PERSONAL']);
    const student = await registerUser('Done Student', 'done-student', ['TRAINEE']);

    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    const routine = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Plano check',
        workouts: [
          {
            name: 'Push',
            position: 1,
            modality: 'STRENGTH',
            scheduledDate: '2026-12-11',
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 8 }],
              },
            ],
          },
          {
            name: 'Easy run',
            position: 2,
            modality: 'RUNNING',
            runType: 'EASY',
            scheduledDate: '2026-12-12',
            exercises: [],
            segments: [{ position: 1, role: 'WORK', targetDistanceMeters: 5000 }],
          },
        ],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/v1/routines/${routine.body.id}/activate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    const strengthId = routine.body.workouts[0].id as string;
    const runId = routine.body.workouts[1].id as string;

    const byTrainer = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/workout-completions`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ workoutId: strengthId, completedOn: '2026-12-11' })
      .expect(201);
    expect(byTrainer.body.modality).toBe('STRENGTH');
    expect(byTrainer.body.completedOn).toBe('2026-12-11');

    const byStudent = await request(app.getHttpServer())
      .post('/v1/me/workout-completions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ workoutId: runId, completedOn: '2026-12-12', notes: 'Feito' })
      .expect(201);
    expect(byStudent.body.modality).toBe('RUNNING');
    expect(byStudent.body.notes).toBe('Feito');

    // Idempotent re-mark
    await request(app.getHttpServer())
      .post('/v1/me/workout-completions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ workoutId: runId, completedOn: '2026-12-12' })
      .expect(201);

    const calendar = await request(app.getHttpServer())
      .get('/v1/me/calendar')
      .query({ from: '2026-12-11', to: '2026-12-12' })
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    const day11 = calendar.body.days.find((d: { date: string }) => d.date === '2026-12-11');
    const day12 = calendar.body.days.find((d: { date: string }) => d.date === '2026-12-12');
    expect(day11.proposedWorkouts[0].isCompleted).toBe(true);
    expect(day11.proposedWorkouts[0].completionId).toBe(byTrainer.body.id);
    expect(day12.proposedWorkouts[0].isCompleted).toBe(true);
    expect(day12.proposedWorkouts[0].modality).toBe('RUNNING');

    await request(app.getHttpServer())
      .delete(`/v1/students/${student.id}/workout-completions/${byTrainer.body.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/v1/me/workout-completions/${byStudent.body.id}`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
  });

  it('Test 17: Phase 1 — Strength HR/calories, Student & dual-role calendar, Personal run detail & GPS route', async () => {
    const masterTrainer = await registerUser('Master Coach', 'p1-master', ['PERSONAL']);
    const dualCoachStudent = await registerUser('Dual Coach+Student', 'p1-dual', [
      'PERSONAL',
      'TRAINEE',
    ]);
    const student = await registerUser('Phase1 Student', 'p1-student', ['TRAINEE']);

    // Link masterTrainer -> dualCoachStudent (dual is a TRAINEE here)
    const inv1 = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${masterTrainer.accessToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${dualCoachStudent.accessToken}`)
      .send({ token: inv1.body.token })
      .expect(200);

    // Link dualCoachStudent -> student (dual is a PERSONAL here)
    const inv2 = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${dualCoachStudent.accessToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv2.body.token })
      .expect(200);

    // Prescribe routine for student (strength + dated run)
    const studentRoutine = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${dualCoachStudent.accessToken}`)
      .send({
        name: 'Plano Fase 1 Aluno',
        workouts: [
          {
            name: 'Pernas Watch',
            position: 1,
            modality: 'STRENGTH',
            scheduledDate: '2026-12-15',
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 10 }],
              },
            ],
          },
          {
            name: 'Longão 10 km',
            position: 2,
            modality: 'RUNNING',
            runType: 'LONG',
            scheduledDate: '2026-12-16',
            exercises: [],
            segments: [{ position: 1, role: 'WORK', targetDistanceMeters: 10000 }],
          },
        ],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/v1/routines/${studentRoutine.body.id}/activate`)
      .set('Authorization', `Bearer ${dualCoachStudent.accessToken}`)
      .expect(200);

    const strengthWorkoutId = studentRoutine.body.workouts[0].id as string;
    const runWorkoutId = studentRoutine.body.workouts[1].id as string;

    // Prescribe routine for dualCoachStudent (as TRAINEE of masterTrainer)
    const dualRoutine = await request(app.getHttpServer())
      .post(`/v1/students/${dualCoachStudent.id}/routines`)
      .set('Authorization', `Bearer ${masterTrainer.accessToken}`)
      .send({
        name: 'Plano Próprio Dual',
        workouts: [
          {
            name: 'Tiros Dual',
            position: 1,
            modality: 'RUNNING',
            runType: 'INTERVAL',
            scheduledDate: '2026-12-16',
            exercises: [],
            segments: [{ position: 1, role: 'WORK', targetDistanceMeters: 5000 }],
          },
        ],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/v1/routines/${dualRoutine.body.id}/activate`)
      .set('Authorization', `Bearer ${masterTrainer.accessToken}`)
      .expect(200);

    // Schedule in-person classes for both relationships on 2026-12-15
    await request(app.getHttpServer())
      .post('/v1/me/in-person-classes')
      .set('Authorization', `Bearer ${dualCoachStudent.accessToken}`)
      .send({
        studentId: student.id,
        startsAt: '2026-12-15T10:00:00.000Z',
        endsAt: '2026-12-15T11:00:00.000Z',
        title: 'Aula com Dual',
        location: 'Academia X',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/v1/me/in-person-classes')
      .set('Authorization', `Bearer ${masterTrainer.accessToken}`)
      .send({
        studentId: dualCoachStudent.id,
        startsAt: '2026-12-15T14:00:00.000Z',
        endsAt: '2026-12-15T15:00:00.000Z',
        title: 'Aula com Master',
        location: 'Studio Master',
      })
      .expect(201);

    // --- 5. Heart rate & calories in strength sessions ---
    await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: randomUUID(),
        workoutId: strengthWorkoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'Pernas Watch',
        startedAt: '2026-12-15T12:00:00.000Z',
        finishedAt: '2026-12-15T12:50:00.000Z',
        avgHeartRate: 20, // invalid (< 30)
        exercises: [
          {
            id: randomUUID(),
            exerciseId: globalExerciseId,
            nameSnapshot: 'Agachamento',
            position: 1,
            sets: [{ id: randomUUID(), position: 1, type: 'WORK', reps: 10, loadKg: 60 }],
          },
        ],
      })
      .expect(400);

    const strengthSessionId = randomUUID();
    const strengthCreated = await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: strengthSessionId,
        workoutId: strengthWorkoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'Pernas Watch',
        startedAt: '2026-12-15T12:00:00.000Z',
        finishedAt: '2026-12-15T12:50:00.000Z',
        avgHeartRate: 128,
        maxHeartRate: 171,
        calories: 312,
        exercises: [
          {
            id: randomUUID(),
            exerciseId: globalExerciseId,
            nameSnapshot: 'Agachamento',
            position: 1,
            sets: [{ id: randomUUID(), position: 1, type: 'WORK', reps: 10, loadKg: 60 }],
          },
        ],
      })
      .expect(201);

    expect(strengthCreated.body.avgHeartRate).toBe(128);
    expect(strengthCreated.body.maxHeartRate).toBe(171);
    expect(strengthCreated.body.calories).toBe(312);

    const trainerSessionList = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/workout-sessions`)
      .set('Authorization', `Bearer ${dualCoachStudent.accessToken}`)
      .expect(200);
    expect(trainerSessionList.body.items[0].avgHeartRate).toBe(128);
    expect(trainerSessionList.body.items[0].maxHeartRate).toBe(171);
    expect(trainerSessionList.body.items[0].calories).toBe(312);

    // --- 4. Calendar for TRAINEE & dual-role PERSONAL+TRAINEE ---
    const studentCalendar = await request(app.getHttpServer())
      .get('/v1/me/calendar')
      .query({ from: '2026-12-15', to: '2026-12-16' })
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);

    const sDay15 = studentCalendar.body.days.find((d: { date: string }) => d.date === '2026-12-15');
    const sDay16 = studentCalendar.body.days.find((d: { date: string }) => d.date === '2026-12-16');
    expect(sDay15.inPersonClasses).toHaveLength(1);
    expect(sDay15.inPersonClasses[0].scope).toBe('TRAINEE');
    expect(sDay15.inPersonClasses[0].trainer.id).toBe(dualCoachStudent.id);
    expect(sDay15.inPersonClasses[0].trainer.name).toBe('Dual Coach+Student');
    expect(sDay15.inPersonClasses[0].location).toBe('Academia X');
    expect(sDay15.proposedWorkouts).toHaveLength(1);
    expect(sDay15.proposedWorkouts[0].scope).toBe('TRAINEE');
    expect(sDay15.proposedWorkouts[0].isCompleted).toBe(true);
    expect(sDay15.proposedWorkouts[0].hasDetailedSession).toBe(true);
    expect(sDay16.proposedWorkouts).toHaveLength(1);
    expect(sDay16.proposedWorkouts[0].workoutName).toBe('Longão 10 km');
    expect(sDay16.proposedWorkouts[0].scheduleSource).toBe('DATE');

    const dualCalendar = await request(app.getHttpServer())
      .get('/v1/me/calendar')
      .query({ from: '2026-12-15', to: '2026-12-16' })
      .set('Authorization', `Bearer ${dualCoachStudent.accessToken}`)
      .expect(200);

    const dDay15 = dualCalendar.body.days.find((d: { date: string }) => d.date === '2026-12-15');
    const dDay16 = dualCalendar.body.days.find((d: { date: string }) => d.date === '2026-12-16');
    // Dual user sees BOTH personal and trainee classes on Dec 15 distinguished by scope
    expect(dDay15.inPersonClasses).toHaveLength(2);
    expect(
      dDay15.inPersonClasses.map((c: { scope: string }) => c.scope).sort(),
    ).toEqual(['PERSONAL', 'TRAINEE']);
    // Dual user sees BOTH student's run (PERSONAL) and own run (TRAINEE) on Dec 16
    expect(dDay16.proposedWorkouts).toHaveLength(2);
    expect(
      dDay16.proposedWorkouts.find((w: { scope: string }) => w.scope === 'PERSONAL').workoutName,
    ).toBe('Longão 10 km');
    expect(
      dDay16.proposedWorkouts.find((w: { scope: string }) => w.scope === 'TRAINEE').workoutName,
    ).toBe('Tiros Dual');

    // --- 2. Run GPS route & personal run session detail ---
    const runSessionId = randomUUID();
    const polyline = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
    const runPayload = {
      id: runSessionId,
      source: 'APP',
      workoutId: runWorkoutId,
      workoutNameSnapshot: 'Longão 10 km',
      startedAt: '2026-12-16T09:00:00.000Z',
      finishedAt: '2026-12-16T09:50:00.000Z',
      feedback: 'Ritmo encaixado',
      distanceMeters: 10000,
      movingSeconds: 3000,
      elapsedSeconds: 3050,
      avgHeartRate: 156,
      maxHeartRate: 178,
      calories: 640,
      route: {
        polyline,
        trimmedMeters: 200,
      },
      segments: [
        {
          id: randomUUID(),
          position: 1,
          kind: 'LAP',
          distanceMeters: 5000,
          durationSeconds: 1510,
          avgPaceSecPerKm: 302,
          avgHeartRate: 152,
        },
        {
          id: randomUUID(),
          position: 2,
          kind: 'LAP',
          distanceMeters: 5000,
          durationSeconds: 1490,
          avgPaceSecPerKm: 298,
          avgHeartRate: 160,
        },
      ],
    };

    const runCreated = await request(app.getHttpServer())
      .post('/v1/me/run-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send(runPayload)
      .expect(201);

    expect(runCreated.body.run.route).toEqual({ polyline });

    const ownRunDetail = await request(app.getHttpServer())
      .get(`/v1/me/run-sessions/${runSessionId}`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(ownRunDetail.body.run.route).toEqual({ polyline });
    expect(ownRunDetail.body.run.segments).toHaveLength(2);

    const trainerRunDetail = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/run-sessions/${runSessionId}`)
      .set('Authorization', `Bearer ${dualCoachStudent.accessToken}`)
      .expect(200);
    expect(trainerRunDetail.body.feedback).toBe('Ritmo encaixado');
    expect(trainerRunDetail.body.run.avgHeartRate).toBe(156);
    expect(trainerRunDetail.body.run.calories).toBe(640);
    expect(trainerRunDetail.body.run.route).toEqual({ polyline });
    expect(trainerRunDetail.body.run.segments).toHaveLength(2);

    // Unlinked trainer cannot access student run detail
    await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/run-sessions/${runSessionId}`)
      .set('Authorization', `Bearer ${masterTrainer.accessToken}`)
      .expect(404);

    // STRAVA-sourced run omits metrics (run: null) when viewed by personal
    const stravaSessionId = randomUUID();
    await prisma.workoutSession.create({
      data: {
        id: stravaSessionId,
        traineeId: student.id,
        workoutId: runWorkoutId,
        routineId: studentRoutine.body.id,
        workoutNameSnapshot: 'Corrida Strava',
        modality: 'RUNNING',
        startedAt: new Date('2026-12-17T08:00:00.000Z'),
        finishedAt: new Date('2026-12-17T08:30:00.000Z'),
        status: 'COMPLETED',
        requestHash: sha256Hex(`strava-${stravaSessionId}`),
        runData: {
          create: {
            source: 'STRAVA',
            distanceMeters: 6000,
            movingSeconds: 1800,
            elapsedSeconds: 1850,
            avgHeartRate: 162,
            calories: 420,
          },
        },
      },
    });

    const stravaPersonalView = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/run-sessions/${stravaSessionId}`)
      .set('Authorization', `Bearer ${dualCoachStudent.accessToken}`)
      .expect(200);
    expect(stravaPersonalView.body.id).toBe(stravaSessionId);
    expect(stravaPersonalView.body.run).toBeNull();
  });

  it('Test 18: Stage 1 — Per-user rate limit (#19), Password reset (#14), Chat report (#9), Account deletion purge (#8)', async () => {
    const emailProvider = app.get<EmailProvider>(EMAIL_PROVIDER);
    const emailSpy = jest.spyOn(emailProvider, 'send');

    const trainerA = await registerUser('Coach A', 's1-coacha', ['PERSONAL']);
    const trainerB = await registerUser('Coach B', 's1-coachb', ['PERSONAL']);
    const student = await registerUser('Stage1 Student', 's1-student', ['TRAINEE']);
    const stranger = await registerUser('Stage1 Stranger', 's1-stranger', ['TRAINEE']);

    // --- #19: Two authenticated users behind the same proxy IP do NOT share rate-limit buckets ---
    const sharedIp = '76.76.21.21';
    const hitA1 = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .set('X-Forwarded-For', sharedIp)
      .expect(200);
    const hitA2 = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .set('X-Forwarded-For', sharedIp)
      .expect(200);
    const hitB1 = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${trainerB.accessToken}`)
      .set('X-Forwarded-For', sharedIp)
      .expect(200);

    const remA1 = Number(hitA1.headers['x-ratelimit-remaining']);
    const remA2 = Number(hitA2.headers['x-ratelimit-remaining']);
    const remB1 = Number(hitB1.headers['x-ratelimit-remaining']);
    expect(remA2).toBe(remA1 - 1);
    // trainerB starts with a fresh counter unaffected by trainerA's 2 calls from the same IP
    expect(remB1).toBe(remA1);

    // --- #14: Forgot & reset password ---
    emailSpy.mockClear();
    await request(app.getHttpServer())
      .post('/v1/auth/password/forgot')
      .set('X-Forwarded-For', '203.0.113.50')
      .send({ email: 'nonexistent-user@opengym.test' })
      .expect(202, { sent: true });
    expect(emailSpy).not.toHaveBeenCalled();

    await request(app.getHttpServer())
      .post('/v1/auth/password/forgot')
      .set('X-Forwarded-For', '203.0.113.51')
      .send({ email: trainerB.email })
      .expect(202, { sent: true });

    expect(emailSpy).toHaveBeenCalledTimes(1);
    const sentResetMail = emailSpy.mock.calls[0][0];
    expect(sentResetMail.to).toBe(trainerB.email);
    const tokenMatch = sentResetMail.text.match(/[?&]token=([^\s&]+)/);
    expect(tokenMatch).not.toBeNull();
    const resetToken = decodeURIComponent(tokenMatch![1]);

    const newPassword = 'Upd4t3dP@ssword!';
    await request(app.getHttpServer())
      .post('/v1/auth/password/reset')
      .send({ token: resetToken, password: newPassword })
      .expect(200, { reset: true });

    // Single-use: second attempt fails with 400 RESET_TOKEN_INVALID
    const reuseAttempt = await request(app.getHttpServer())
      .post('/v1/auth/password/reset')
      .send({ token: resetToken, password: 'AnotherValidPassword1!' })
      .expect(400);
    expect(reuseAttempt.body.error.code).toBe('RESET_TOKEN_INVALID');

    // Old refresh token was revoked upon password reset
    await request(app.getHttpServer())
      .post('/v1/auth/refresh')
      .send({ refreshToken: trainerB.refreshToken })
      .expect(401);

    // Old password rejected, new password succeeds and returns expiresIn (#12)
    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: trainerB.email, password: trainerB.password })
      .expect(401);

    const relogin = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: trainerB.email, password: newPassword })
      .expect(200);
    expect(typeof relogin.body.expiresIn).toBe('number');
    expect(relogin.body.tokenType).toBe('Bearer');

    // --- #9: Chat message reporting (Apple Guideline 1.2) ---
    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    const threadRes = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/chat/thread`)
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .expect(201);
    const threadId = threadRes.body.id as string;

    const trainerMsg = await request(app.getHttpServer())
      .post(`/v1/chat/threads/${threadId}/messages`)
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .send({ body: 'Mensagem do personal para teste de denúncia' })
      .expect(201);

    const studentMsg = await request(app.getHttpServer())
      .post(`/v1/chat/threads/${threadId}/messages`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ body: 'Mensagem do aluno que será apagada no DELETE /me' })
      .expect(201);

    // Cannot report own message
    await request(app.getHttpServer())
      .post(`/v1/chat/threads/${threadId}/messages/${trainerMsg.body.id}/report`)
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .send({ reason: 'Auto-denúncia inválida' })
      .expect(400);

    // Third party gets 404
    await request(app.getHttpServer())
      .post(`/v1/chat/threads/${threadId}/messages/${trainerMsg.body.id}/report`)
      .set('Authorization', `Bearer ${stranger.accessToken}`)
      .send({ reason: 'Intruso' })
      .expect(404);

    // Student reports trainer's message -> 201 + email to support
    emailSpy.mockClear();
    await request(app.getHttpServer())
      .post(`/v1/chat/threads/${threadId}/messages/${trainerMsg.body.id}/report`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ reason: 'Conteúdo inadequado no chat' })
      .expect(201, { reported: true });
    expect(emailSpy).toHaveBeenCalledTimes(1);
    expect(emailSpy.mock.calls[0][0].text).toContain('Conteúdo inadequado no chat');
    expect(emailSpy.mock.calls[0][0].text).toContain(
      'Mensagem do personal para teste de denúncia',
    );

    // Duplicate report by same user -> 200 idempotent, no duplicate DB row or email
    emailSpy.mockClear();
    await request(app.getHttpServer())
      .post(`/v1/chat/threads/${threadId}/messages/${trainerMsg.body.id}/report`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ reason: 'Conteúdo inadequado no chat' })
      .expect(200, { reported: true });
    expect(emailSpy).not.toHaveBeenCalled();

    const reportCount = await prisma.chatMessageReport.count({
      where: { messageId: trainerMsg.body.id },
    });
    expect(reportCount).toBe(1);

    // --- #8: Complete account deletion purge ---
    const uploadedMedia = await request(app.getHttpServer())
      .post('/v1/media')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .attach('file', VALID_PNG, 'avatar.png')
      .expect(201);

    await request(app.getHttpServer())
      .put('/v1/me/avatar')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ mediaId: uploadedMedia.body.id })
      .expect(200);

    await request(app.getHttpServer())
      .post('/v1/me/device-tokens')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ platform: 'IOS', token: `apns-token-${randomUUID()}` })
      .expect(201);

    const purgeRunId = randomUUID();
    await request(app.getHttpServer())
      .post('/v1/me/run-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: purgeRunId,
        source: 'APP',
        workoutNameSnapshot: 'Corrida com GPS',
        startedAt: '2026-12-10T09:00:00.000Z',
        finishedAt: '2026-12-10T09:30:00.000Z',
        feedback: 'Perto da minha casa',
        distanceMeters: 5000,
        movingSeconds: 1800,
        elapsedSeconds: 1820,
        route: { polyline: '_p~iF~ps|U_ulLnnqC', trimmedMeters: 200 },
      })
      .expect(201);

    const originalStudentEmail = student.email;
    await request(app.getHttpServer())
      .delete('/v1/me')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ confirmEmail: originalStudentEmail })
      .expect(200, { deleted: true });

    // Sent chat message deleted
    const remainingStudentMsg = await prisma.chatMessage.findUnique({
      where: { id: studentMsg.body.id },
    });
    expect(remainingStudentMsg).toBeNull();

    // Uploaded media marked DELETED
    const purgedMedia = await prisma.mediaAsset.findUnique({
      where: { id: uploadedMedia.body.id },
    });
    expect(purgedMedia?.status).toBe('DELETED');

    // Device push tokens deleted
    const remainingTokens = await prisma.devicePushToken.count({
      where: { userId: student.id },
    });
    expect(remainingTokens).toBe(0);

    // GPS route and free-text feedback cleared from anonymized run session
    const purgedRun = await prisma.workoutSession.findUnique({
      where: { id: purgeRunId },
      include: { runData: true },
    });
    expect(purgedRun?.feedback).toBeNull();
    expect(purgedRun?.runData?.routePolyline).toBeNull();
    expect(purgedRun?.runData?.routeTrimmedMeters).toBeNull();

    // Same email can immediately register a fresh account
    await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({
        name: 'Recreated Student',
        email: originalStudentEmail,
        password: 'Str0ngP@ssw0rd!',
        roles: ['TRAINEE'],
      })
      .expect(201);

    emailSpy.mockRestore();
  });

  it('Keeps anamnesis versions private and purges them on student account deletion', async () => {
    const student = await registerUser('Anamnesis Student', 'anamnesis-student', ['TRAINEE']);
    const trainer = await registerUser('Anamnesis Trainer', 'anamnesis-trainer', ['PERSONAL']);
    const stranger = await registerUser('Anamnesis Stranger', 'anamnesis-stranger', ['PERSONAL']);
    const ownPath = '/v1/me/anamnesis';
    const studentPath = `/v1/students/${student.id}/anamnesis`;
    const studentAuth = `Bearer ${student.accessToken}`;
    const trainerAuth = `Bearer ${trainer.accessToken}`;
    const strangerAuth = `Bearer ${stranger.accessToken}`;
    const api = () => request(app.getHttpServer());

    await api().get(ownPath).set('Authorization', studentAuth).expect(200, 'null');
    await api()
      .put(ownPath)
      .set('Authorization', studentAuth)
      .send({ heightCm: 168, weightKg: 62.5, conditions: ['HYPERTENSION'] })
      .expect(200);

    await prisma.trainerStudentLink.create({
      data: { trainerId: trainer.id, studentId: student.id },
    });
    await api().get(studentPath).set('Authorization', strangerAuth).expect(404);
    await api().put(studentPath).set('Authorization', strangerAuth).send({}).expect(404);
    const updated = await api()
      .put(studentPath)
      .set('Authorization', trainerAuth)
      .send({
        activityLevel: 'MODERATE',
        parqAnswers: {
          chestPain: false,
          dizziness: false,
          boneOrJoint: true,
          bloodPressureMeds: true,
          otherReason: false,
        },
      })
      .expect(200);
    expect(updated.body.updatedBy).toBe(trainer.id);
    expect(updated.body.heightCm).toBeNull();
    await api().get(ownPath).set('Authorization', studentAuth).expect(200, updated.body);
    expect(await prisma.anamnesisVersion.count({ where: { studentId: student.id } })).toBe(2);

    await api().post(`/v1/students/${student.id}/deactivate`).set('Authorization', trainerAuth).expect(200);
    await api().get(studentPath).set('Authorization', trainerAuth).expect(404);
    await api().put(studentPath).set('Authorization', trainerAuth).send({}).expect(404);
    await api().get(ownPath).set('Authorization', studentAuth).expect(200, updated.body);

    await api()
      .delete('/v1/me')
      .set('Authorization', studentAuth)
      .send({ confirmEmail: student.email })
      .expect(200);
    expect(await prisma.anamnesisVersion.count({ where: { studentId: student.id } })).toBe(0);
  });

  it('BUG-08: PATCH /me name/CREF and authenticated password change', async () => {
    const personal = await registerUser('Perfil Personal', 'perfil-pt', ['PERSONAL']);
    const auth = `Bearer ${personal.accessToken}`;

    const me = await request(app.getHttpServer()).get('/v1/me').set('Authorization', auth).expect(200);
    expect(me.body.cref).toBeNull();

    const patched = await request(app.getHttpServer())
      .patch('/v1/me')
      .set('Authorization', auth)
      .send({ name: 'Ana CREF', cref: '123456-G/SP' })
      .expect(200);
    expect(patched.body.name).toBe('Ana CREF');
    expect(patched.body.cref).toBe('123456-G/SP');

    await request(app.getHttpServer())
      .patch('/v1/me')
      .set('Authorization', auth)
      .send({ cref: 'invalid' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/auth/password/change')
      .set('Authorization', auth)
      .send({ currentPassword: 'wrong-password', newPassword: 'N3wStr0ngP@ss!' })
      .expect(400)
      .expect((res) => {
        expect(res.body.error.code).toBe('CURRENT_PASSWORD_INVALID');
      });

    await request(app.getHttpServer())
      .post('/v1/auth/password/change')
      .set('Authorization', auth)
      .send({ currentPassword: personal.password, newPassword: 'N3wStr0ngP@ss!' })
      .expect(200);

    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: personal.email, password: personal.password })
      .expect(401);

    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: personal.email, password: 'N3wStr0ngP@ss!' })
      .expect(200);
  });

  it('Workout session source, personalReply via chat, and invalid workoutSessionId', async () => {
    const trainer = await registerUser('Reply Coach', 'reply-pt', ['PERSONAL']);
    const student = await registerUser('Reply Student', 'reply-st', ['TRAINEE']);

    const inv = await request(app.getHttpServer())
      .post('/v1/invitations')
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({})
      .expect(201);
    await request(app.getHttpServer())
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({ token: inv.body.token })
      .expect(200);

    const routine = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/routines`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        name: 'Plano reply',
        workouts: [
          {
            name: 'A',
            position: 1,
            exercises: [
              {
                exerciseId: globalExerciseId,
                position: 1,
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 10, targetLoadKg: 40 }],
              },
            ],
          },
        ],
      })
      .expect(201);
    const workoutId = routine.body.workouts[0].id as string;
    await request(app.getHttpServer())
      .post(`/v1/routines/${routine.body.id}/activate`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

    const sessionId = randomUUID();
    await request(app.getHttpServer())
      .post('/v1/me/workout-sessions')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        id: sessionId,
        workoutId,
        routineRevision: 1,
        workoutNameSnapshot: 'A',
        startedAt: '2026-12-14T10:00:00.000Z',
        finishedAt: '2026-12-14T10:40:00.000Z',
        exercises: [
          {
            id: randomUUID(),
            exerciseId: globalExerciseId,
            nameSnapshot: 'Agachamento',
            position: 1,
            sets: [{ id: randomUUID(), position: 1, type: 'WORK', reps: 10, loadKg: 40 }],
          },
        ],
      })
      .expect(201);

    const detailBefore = await request(app.getHttpServer())
      .get(`/v1/me/workout-sessions/${sessionId}`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(detailBefore.body.source).toBe('PHONE');
    expect(detailBefore.body.personalReply).toBeNull();

    const thread = await request(app.getHttpServer())
      .post(`/v1/students/${student.id}/chat/thread`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(201);

    await request(app.getHttpServer())
      .post(`/v1/chat/threads/${thread.body.id}/messages`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({ body: 'sessão inexistente', workoutSessionId: randomUUID() })
      .expect(400);

    const reply = await request(app.getHttpServer())
      .post(`/v1/chat/threads/${thread.body.id}/messages`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .send({
        body: 'Boa! Na próxima baixa a carga.',
        workoutSessionId: sessionId,
      })
      .expect(201);
    expect(reply.body.workoutSessionId).toBe(sessionId);

    const detailAfter = await request(app.getHttpServer())
      .get(`/v1/me/workout-sessions/${sessionId}`)
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(200);
    expect(detailAfter.body.personalReply).toEqual(
      expect.objectContaining({
        body: 'Boa! Na próxima baixa a carga.',
        senderId: trainer.id,
      }),
    );

    const trainerList = await request(app.getHttpServer())
      .get(`/v1/students/${student.id}/workout-sessions`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);
    expect(trainerList.body.items[0].source).toBe('PHONE');
    expect(trainerList.body.items[0].personalReply?.body).toBe('Boa! Na próxima baixa a carga.');
  });
});
