import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import * as path from 'node:path';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import {
  DEV_USER_EMAIL,
  DEV_USER_ID_HEADER,
} from '../src/common/auth/jwt-auth.guard';
import { PrismaService } from '../src/database/prisma.service';

/**
 * Valida o modo de desenvolvimento AUTH_DISABLED=true.
 *
 * Roda em um arquivo separado porque o outro e2e-spec fixa AUTH_DISABLED=false.
 * A configuração é lida no bootstrap de cada arquivo de teste.
 */
describe('Auth bypass (AUTH_DISABLED=true) e2e', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const uploadTestDir = path.resolve(__dirname, '..', 'tmp-test-uploads-auth-disabled');

  async function registerTrainee() {
    const email = `bypass-${randomUUID().slice(0, 8)}@opengym.test`;
    const res = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({ name: 'Bypass Trainee', email, password: 'Str0ngP@ssw0rd!', roles: ['TRAINEE'] })
      .expect(201);

    return {
      id: res.body.user.id as string,
      email,
    };
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.AUTH_DISABLED = 'true';
    process.env.UPLOAD_DIR = uploadTestDir;
    process.env.STORAGE_DRIVER = 'local';
    process.env.EMAIL_PROVIDER = 'noop';
    process.env.PUSH_PROVIDER = 'noop';
    process.env.OUTBOX_POLL_INTERVAL_MS = '0';
    process.env.THROTTLE_LIMIT = '1000';
    delete process.env.DEV_USER_ID;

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
    await rm(uploadTestDir, { recursive: true, force: true });
  });

  it('serves protected routes without an Authorization header using the default dev user', async () => {
    const res = await request(app.getHttpServer()).get('/v1/me').expect(200);

    expect(res.body.email).toBe(DEV_USER_EMAIL);
    expect(res.body.roles).toEqual(expect.arrayContaining(['PERSONAL', 'TRAINEE']));
  });

  it('uses X-Dev-User-Id to impersonate an existing user', async () => {
    const trainee = await registerTrainee();

    const res = await request(app.getHttpServer())
      .get('/v1/me')
      .set(DEV_USER_ID_HEADER, trainee.id)
      .expect(200);

    expect(res.body.id).toBe(trainee.id);
    expect(res.body.email).toBe(trainee.email);
    expect(res.body.roles).toEqual(['TRAINEE']);
  });

  it('ignores role restrictions while auth is disabled', async () => {
    const trainee = await registerTrainee();

    // GET /v1/students exige PERSONAL no modo autenticado.
    const res = await request(app.getHttpServer())
      .get('/v1/students')
      .set(DEV_USER_ID_HEADER, trainee.id)
      .expect(200);

    expect(res.body).toBeDefined();
  });

  it('rejects malformed or unknown X-Dev-User-Id values', async () => {
    const malformed = await request(app.getHttpServer())
      .get('/v1/me')
      .set(DEV_USER_ID_HEADER, 'not-a-uuid')
      .expect(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');

    const unknown = await request(app.getHttpServer())
      .get('/v1/me')
      .set(DEV_USER_ID_HEADER, randomUUID())
      .expect(400);
    expect(unknown.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('keeps auth endpoints working and allows logout without a token', async () => {
    const trainee = await registerTrainee();

    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: trainee.email, password: 'Str0ngP@ssw0rd!' })
      .expect(200);

    await request(app.getHttpServer())
      .post('/v1/auth/logout')
      .set(DEV_USER_ID_HEADER, trainee.id)
      .send({})
      .expect(200);

    // O usuário dev padrão é criado sob demanda e continua disponível.
    await expect(prisma.user.findUnique({ where: { email: DEV_USER_EMAIL } })).resolves.not.toBeNull();
  });
});
