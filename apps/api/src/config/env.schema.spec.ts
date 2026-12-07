import { validateEnv } from './env.schema';

describe('env.schema', () => {
  it('validates valid environment variables and applies defaults', () => {
    const env = validateEnv({
      DATABASE_URL: 'postgresql://opengym:opengym@localhost:5433/opengym',
      JWT_ACCESS_SECRET: 'a-very-secure-secret-with-at-least-32-chars',
    });

    expect(env.PORT).toBe(3000);
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3001']);
    expect(env.AUTH_DISABLED).toBe(false);
  });

  it('parses AUTH_DISABLED from string and boolean values', () => {
    const base = {
      DATABASE_URL: 'postgresql://opengym:opengym@localhost:5433/opengym',
      JWT_ACCESS_SECRET: 'a-very-secure-secret-with-at-least-32-chars',
    };

    expect(validateEnv({ ...base, AUTH_DISABLED: 'true' }).AUTH_DISABLED).toBe(true);
    expect(validateEnv({ ...base, AUTH_DISABLED: 'false' }).AUTH_DISABLED).toBe(false);
    expect(validateEnv({ ...base, AUTH_DISABLED: true }).AUTH_DISABLED).toBe(true);
  });

  it('refuses AUTH_DISABLED=true in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        AUTH_DISABLED: 'true',
        DATABASE_URL: 'postgresql://opengym:opengym@localhost:5433/opengym',
        JWT_ACCESS_SECRET: 'a-very-secure-secret-with-at-least-32-chars',
      }),
    ).toThrow(/AUTH_DISABLED cannot be true/);
  });

  it('rejects missing DATABASE_URL or short JWT_ACCESS_SECRET', () => {
    expect(() =>
      validateEnv({
        DATABASE_URL: '',
        JWT_ACCESS_SECRET: 'short',
      }),
    ).toThrow(/Invalid environment configuration/);
  });
});
