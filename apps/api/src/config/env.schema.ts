import { z } from 'zod';

const boolish = z.preprocess((value) => {
  if (typeof value === 'string') {
    return value.trim().toLowerCase();
  }
  return value;
}, z.union([z.boolean(), z.enum(['true', 'false'])]).transform((value) => value === true || value === 'true'));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3001')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /** Neon direct/unpooled URL for Prisma migrate; locally usually equals DATABASE_URL. */
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
  /**
   * Bypass de desenvolvimento: quando true, nenhuma rota exige Bearer token.
   * O usuário usado é DEV_USER_ID, o header X-Dev-User-Id ou o usuário dev padrão.
   * Aceita true/false case-insensitive. Em production gera aviso (não bloqueia).
   */
  AUTH_DISABLED: boolish.default(false),
  /** UUID opcional de um usuário já existente para usar como identidade dev padrão. */
  DEV_USER_ID: z.string().uuid().optional(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  /** Janela em dias para editar startedAt/finishedAt/feedback de uma sessão. */
  SESSION_EDIT_WINDOW_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  /** Duração máxima permitida de uma sessão (horas). */
  SESSION_MAX_DURATION_HOURS: z.coerce.number().int().min(1).max(24).default(8),
  ARGON2_MEMORY_COST: z.coerce.number().int().min(4096).default(65536),
  ARGON2_TIME_COST: z.coerce.number().int().min(1).default(3),
  ARGON2_PARALLELISM: z.coerce.number().int().min(1).default(1),
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  /** Limite geral de upload (imagens e fallback). */
  UPLOAD_MAX_BYTES: z.coerce.number().int().min(1024).default(10485760),
  /** Limite específico para MP4. Default 100 MiB para uso local. */
  VIDEO_UPLOAD_MAX_BYTES: z.coerce.number().int().min(1024).default(104857600),
  /** TTL das URLs assinadas de mídia (segundos). */
  MEDIA_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(300),
  /** Base pública opcional para montar URL absoluta (ex.: https://api.movy.app). */
  PUBLIC_API_BASE_URL: z.string().url().optional(),
  /** Storage local por padrão; s3 ou blob quando configurados. */
  STORAGE_DRIVER: z.enum(['local', 's3', 'blob']).default('local'),
  S3_BUCKET: z.string().min(1).optional(),
  S3_REGION: z.string().min(1).optional(),
  S3_ENDPOINT: z.string().url().optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_FORCE_PATH_STYLE: boolish.default(true),
  /** Vercel Blob read-write token (required for client uploads / non-OIDC). */
  BLOB_READ_WRITE_TOKEN: z.string().min(1).optional(),
  BLOB_STORE_ID: z.string().min(1).optional(),
  /** Provedor de e-mail transacional. noop = local sem rede. */
  EMAIL_PROVIDER: z.enum(['resend', 'noop']).default('noop'),
  RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(3).optional(),
  /** E-mail da equipe de suporte para denúncias de conteúdo (#9). */
  SUPPORT_EMAIL: z.string().email().default('suporte@movy.app'),
  /** Base URL da tela de redefinição de senha no painel/universal link (#14). */
  PASSWORD_RESET_URL_BASE: z.string().url().default('https://painel.movy.app/redefinir-senha'),
  /** Validade do token de redefinição de senha em minutos (#14). Default: 60 (1h). */
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  /** Push local-first: noop não chama rede. */
  PUSH_PROVIDER: z.enum(['noop', 'fcm', 'multi']).default('noop'),
  FCM_PROJECT_ID: z.string().min(1).optional(),
  FCM_CLIENT_EMAIL: z.string().email().optional(),
  APNS_TEAM_ID: z.string().min(1).optional(),
  APNS_KEY_ID: z.string().min(1).optional(),
  APNS_PRIVATE_KEY: z.string().min(1).optional(),
  APNS_TOPIC: z.string().min(1).default('app.movy.aluno'),
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().min(1).optional(),
  FCM_PRIVATE_KEY: z.string().min(1).optional(),
  /** Worker de outbox (ms). 0 desliga o poller (útil em testes). */
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(0).max(600_000).default(5_000),
  THROTTLE_TTL_SECONDS: z.coerce.number().int().min(1).default(60),
  THROTTLE_LIMIT: z.coerce.number().int().min(1).default(120),
  /** Limite por usuário autenticado por janela (default: max(THROTTLE_LIMIT, 300)). */
  USER_THROTTLE_LIMIT: z.coerce.number().int().min(1).optional(),
  AUTH_THROTTLE_LIMIT: z.coerce.number().int().min(1).default(20),
  PUBLIC_THROTTLE_LIMIT: z.coerce.number().int().min(1).default(60),
  /**
   * Strava OAuth + sync. Optional in all environments.
   * When unset, Strava routes return 503 STRAVA_NOT_CONFIGURED.
   * If any core Strava var is set, the full core set is required (all-or-nothing).
   */
  STRAVA_CLIENT_ID: z.string().min(1).optional(),
  STRAVA_CLIENT_SECRET: z.string().min(1).optional(),
  STRAVA_REDIRECT_URI: z.string().url().optional(),
  STRAVA_WEBHOOK_VERIFY_TOKEN: z.string().min(32).optional(),
  STRAVA_WEBHOOK_SUBSCRIPTION_ID: z.string().min(1).optional(),
  STRAVA_TOKEN_ENCRYPTION_KEY: z.string().min(1).optional(),
  STRAVA_TOKEN_KEY_VERSION: z.coerce.number().int().min(1).default(1),
  STRAVA_API_BASE_URL: z.string().url().default('https://www.strava.com/api/v3'),
  STRAVA_OAUTH_BASE_URL: z.string().url().default('https://www.strava.com'),
  STRAVA_BACKFILL_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  STRAVA_BACKFILL_REQUESTS_PER_TICK: z.coerce.number().int().min(1).max(100).default(20),
  STRAVA_WORKER_SECRET: z.string().min(32).optional(),
  STRAVA_SYNC_POLL_INTERVAL_MS: z.coerce.number().int().min(0).max(600_000).default(0),
  STRAVA_CONSENT_POLICY_VERSION: z.string().min(1).default('2026-12-09'),
  MOVY_APP_STRAVA_REDIRECT: z.string().url().default('movy://integracoes/strava'),
  MOVY_WEB_STRAVA_REDIRECT: z
    .string()
    .url()
    .startsWith('https://')
    .default('https://painel.movy.app/integracoes/strava'),
  /** Optional auth for external/manual worker triggers. */
  CRON_SECRET: z.string().min(1).optional(),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  if (parsed.data.NODE_ENV === 'production' && parsed.data.AUTH_DISABLED) {
    console.warn(
      'WARNING: AUTH_DISABLED=true in production. Protected routes will not require Bearer tokens.',
    );
  }

  if (parsed.data.EMAIL_PROVIDER === 'resend') {
    if (!parsed.data.RESEND_API_KEY) {
      throw new Error(
        'Invalid environment configuration: RESEND_API_KEY is required when EMAIL_PROVIDER=resend.',
      );
    }
    if (!parsed.data.EMAIL_FROM) {
      throw new Error(
        'Invalid environment configuration: EMAIL_FROM is required when EMAIL_PROVIDER=resend.',
      );
    }
  }

  if (parsed.data.STORAGE_DRIVER === 's3') {
    const missing = [
      !parsed.data.S3_BUCKET ? 'S3_BUCKET' : null,
      !parsed.data.S3_REGION ? 'S3_REGION' : null,
      !parsed.data.S3_ACCESS_KEY_ID ? 'S3_ACCESS_KEY_ID' : null,
      !parsed.data.S3_SECRET_ACCESS_KEY ? 'S3_SECRET_ACCESS_KEY' : null,
    ].filter(Boolean);
    if (missing.length > 0) {
      throw new Error(
        `Invalid environment configuration: ${missing.join(', ')} required when STORAGE_DRIVER=s3.`,
      );
    }
  }

  if (parsed.data.STORAGE_DRIVER === 'blob') {
    const hasOidc = Boolean(parsed.data.BLOB_STORE_ID);
    const hasToken = Boolean(parsed.data.BLOB_READ_WRITE_TOKEN);
    if (!hasOidc && !hasToken) {
      throw new Error(
        'Invalid environment configuration: BLOB_READ_WRITE_TOKEN or BLOB_STORE_ID required when STORAGE_DRIVER=blob.',
      );
    }
  }

  if (parsed.data.PUSH_PROVIDER === 'fcm') {
    const missing = [
      !parsed.data.FCM_PROJECT_ID ? 'FCM_PROJECT_ID' : null,
      !parsed.data.FCM_CLIENT_EMAIL ? 'FCM_CLIENT_EMAIL' : null,
      !parsed.data.FCM_PRIVATE_KEY ? 'FCM_PRIVATE_KEY' : null,
    ].filter(Boolean);
    if (missing.length > 0) {
      throw new Error(
        `Invalid environment configuration: ${missing.join(', ')} required when PUSH_PROVIDER=fcm.`,
      );
    }
  }

  const stravaCore = [
    { key: 'STRAVA_CLIENT_ID', value: parsed.data.STRAVA_CLIENT_ID },
    { key: 'STRAVA_CLIENT_SECRET', value: parsed.data.STRAVA_CLIENT_SECRET },
    { key: 'STRAVA_REDIRECT_URI', value: parsed.data.STRAVA_REDIRECT_URI },
    { key: 'STRAVA_WEBHOOK_VERIFY_TOKEN', value: parsed.data.STRAVA_WEBHOOK_VERIFY_TOKEN },
    { key: 'STRAVA_TOKEN_ENCRYPTION_KEY', value: parsed.data.STRAVA_TOKEN_ENCRYPTION_KEY },
    { key: 'STRAVA_WORKER_SECRET', value: parsed.data.STRAVA_WORKER_SECRET },
  ];
  const anyStravaSet = stravaCore.some((item) => Boolean(item.value));
  if (anyStravaSet) {
    const missing = stravaCore.filter((item) => !item.value).map((item) => item.key);
    if (missing.length > 0) {
      throw new Error(
        `Invalid environment configuration: ${missing.join(', ')} required when enabling Strava.`,
      );
    }
  }

  return parsed.data;
}

export function isStravaConfigured(env: EnvConfig): boolean {
  return Boolean(
    env.STRAVA_CLIENT_ID &&
      env.STRAVA_CLIENT_SECRET &&
      env.STRAVA_REDIRECT_URI &&
      env.STRAVA_TOKEN_ENCRYPTION_KEY &&
      env.STRAVA_WORKER_SECRET,
  );
}
