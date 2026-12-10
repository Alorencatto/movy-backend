import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/database/prisma.service';

describe('Student profiles and paused links (e2e)', () => {
  let app: INestApplication;
  const userIds: string[] = [];

  async function register(role: 'PERSONAL' | 'TRAINEE') {
    const email = `phase2-${randomUUID()}@opengym.test`;
    const res = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({ name: 'Nome da conta', email, password: 'Str0ngP@ssw0rd!', roles: [role] })
      .expect(201);

    const id = res.body.user.id as string;
    userIds.push(id);
    return { id, auth: `Bearer ${res.body.accessToken}` };
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_DISABLED = 'false';
    process.env.EMAIL_PROVIDER = 'noop';
    process.env.PUSH_PROVIDER = 'noop';
    process.env.OUTBOX_POLL_INTERVAL_MS = '0';
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.get(PrismaService).user.deleteMany({ where: { id: { in: userIds } } });
      await app.close();
    }
  });

  it('copies invite details, isolates edits and keeps the same relationship after reactivation', async () => {
    const trainer = await register('PERSONAL');
    const otherTrainer = await register('PERSONAL');
    const student = await register('TRAINEE');
    const http = request(app.getHttpServer());
    const studentUrl = `/v1/students/${student.id}`;
    const profile = {
      name: 'Nome no painel',
      email: 'cadastro@example.com',
      whatsapp: '+5511999998888',
      birthDate: '1996-02-29',
      goal: 'HYPERTROPHY',
      goalNotes: 'Ganhar massa',
    };

    await http.post('/v1/invitations').set('Authorization', trainer.auth)
      .send({ ...profile, birthDate: '1995-02-29', whatsapp: '11999998888' }).expect(400);
    const invitation = await http.post('/v1/invitations').set('Authorization', trainer.auth)
      .send(profile).expect(201);
    await http.post('/v1/invitations/accept').set('Authorization', student.auth)
      .send({ token: invitation.body.token }).expect(200);

    const detail = await http.get(studentUrl).set('Authorization', trainer.auth).expect(200);
    expect(detail.body).toMatchObject({ ...profile, status: 'ACTIVE' });

    await http.patch(studentUrl).set('Authorization', otherTrainer.auth)
      .send({ name: 'Outro personal' }).expect(404);
    const edit = await http.patch(studentUrl).set('Authorization', trainer.auth)
      .send({ goalNotes: null }).expect(200);
    expect(edit.body).toMatchObject({ ...profile, goalNotes: null });

    const thread = await http.post(`${studentUrl}/chat/thread`).set('Authorization', trainer.auth)
      .expect(201);
    const pause = await http.post(`${studentUrl}/deactivate`).set('Authorization', trainer.auth)
      .expect(200);
    expect(pause.body).toEqual({ status: 'INACTIVE' });
    const hidden = await http.get('/v1/students').set('Authorization', trainer.auth).expect(200);
    expect(hidden.body.items).toEqual([]);
    const inactive = await http.get('/v1/students?status=INACTIVE')
      .set('Authorization', trainer.auth).expect(200);
    expect(inactive.body.items).toEqual([
      expect.objectContaining({ studentId: student.id, status: 'INACTIVE', goal: profile.goal }),
    ]);

    await http.post(`${studentUrl}/routines`).set('Authorization', trainer.auth)
      .send({ name: 'Rotina nova' }).expect(404);
    const existingThread = await http.post(`${studentUrl}/chat/thread`)
      .set('Authorization', trainer.auth).expect(201);
    expect(existingThread.body.id).toBe(thread.body.id);
    const duplicateInvitation = await http.post('/v1/invitations')
      .set('Authorization', trainer.auth).send({}).expect(201);
    const duplicate = await http.post('/v1/invitations/accept')
      .set('Authorization', student.auth).send({ token: duplicateInvitation.body.token }).expect(409);
    expect(duplicate.body.error.code).toBe('LINK_ALREADY_EXISTS');

    const resume = await http.post(`${studentUrl}/activate`).set('Authorization', trainer.auth)
      .expect(200);
    expect(resume.body).toEqual({ status: 'ACTIVE' });
    const resumed = await http.get(studentUrl).set('Authorization', trainer.auth).expect(200);
    expect(resumed.body).toMatchObject({ linkId: detail.body.linkId, status: 'ACTIVE' });

    await http.post(`${studentUrl}/deactivate`).set('Authorization', trainer.auth).expect(200);
    await http.delete(`${studentUrl}/link`).set('Authorization', trainer.auth).expect(200);
    await http.post(`${studentUrl}/activate`).set('Authorization', trainer.auth).expect(404);
  });
});
