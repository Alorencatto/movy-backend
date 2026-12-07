import { z } from 'zod';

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
  /**
   * Bypass de desenvolvimento: quando true, nenhuma rota exige Bearer token.
   * O usuário usado é DEV_USER_ID, o header X-Dev-User-Id ou o usuário dev padrão.
   * Nunca pode ser true com NODE_ENV=production.
   */
  AUTH_DISABLED: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .default(false)
    .transform((value) => (typeof value === 'boolean' ? value : value === 'true')),
  /** UUID opcional de um usuário já existente para usar como identidade dev padrão. */
  DEV_USER_ID: z.string().uuid().optional(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  ARGON2_MEMORY_COST: z.coerce.number().int().min(4096).default(65536),
  ARGON2_TIME_COST: z.coerce.number().int().min(1).default(3),
  ARGON2_PARALLELISM: z.coerce.number().int().min(1).default(1),
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  UPLOAD_MAX_BYTES: z.coerce.number().int().min(1024).default(10485760),
  THROTTLE_TTL_SECONDS: z.coerce.number().int().min(1).default(60),
  THROTTLE_LIMIT: z.coerce.number().int().min(1).default(120),
  AUTH_THROTTLE_LIMIT: z.coerce.number().int().min(1).default(20),
  PUBLIC_THROTTLE_LIMIT: z.coerce.number().int().min(1).default(60),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): EnvConfig {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  if (parsed.data.NODE_ENV === 'production' && parsed.data.AUTH_DISABLED) {
    throw new Error(
      'Invalid environment configuration: AUTH_DISABLED cannot be true when NODE_ENV=production.',
    );
  }

  return parsed.data;
}
