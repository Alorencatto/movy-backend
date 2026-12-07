import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import * as path from 'node:path';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { sha256Hex } from '../src/common/crypto/crypto.util';
import { PrismaService } from '../src/database/prisma.service';

// Minimal valid 1x1 PNG buffer
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe('Open Gym Backend MVP (e2e)', () => {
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
    process.env.NODE_ENV = 'test';
    process.env.AUTH_DISABLED = 'false';
    process.env.UPLOAD_DIR = uploadTestDir;
    process.env.UPLOAD_MAX_BYTES = '102400'; // 100 KB for fast limit testing
    process.env.THROTTLE_LIMIT = '1000';

    const { AppModule } = await import('../src/app.module');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);

    // Ensure at least one global exercise exists for tests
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
                plannedSets: [{ position: 1, type: 'WORK', targetReps: 10, targetLoadKg: 50 }],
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
      .set('Authorization', `Bearer ${solo.accessToken}`)
      .expect(200);

    const sessionId = randomUUID();
    await request(app.getHttpServer())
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
      .send({})
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/v1/invitations/${invRevoke.body.id}`)
      .set('Authorization', `Bearer ${trainer.accessToken}`)
      .expect(200);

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
                exerciseId: globalExerciseId,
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
  });
});
