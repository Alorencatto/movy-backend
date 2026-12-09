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

  it('accepts AUTH_DISABLED=true in production with case-insensitive values', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(
      validateEnv({
        NODE_ENV: 'production',
        AUTH_DISABLED: 'TRUE',
        DATABASE_URL: 'postgresql://opengym:opengym@localhost:5433/opengym',
        JWT_ACCESS_SECRET: 'a-very-secure-secret-with-at-least-32-chars',
      }).AUTH_DISABLED,
    ).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('allows production without Strava (routes return STRAVA_NOT_CONFIGURED)', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://opengym:opengym@localhost:5433/opengym',
        JWT_ACCESS_SECRET: 'a-very-secure-secret-with-at-least-32-chars',
      }),
    ).not.toThrow();
  });

  it('requires the full Strava core set when any Strava var is present', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://opengym:opengym@localhost:5433/opengym',
        JWT_ACCESS_SECRET: 'a-very-secure-secret-with-at-least-32-chars',
        STRAVA_CLIENT_ID: '123',
      }),
    ).toThrow(/STRAVA_CLIENT_SECRET/);
  });

  it('rejects missing DATABASE_URL or short JWT_ACCESS_SECRET', () => {
    expect(() =>
      validateEnv({
        DATABASE_URL: '',
        JWT_ACCESS_SECRET: 'short',
      }),
    ).toThrow(/Invalid environment configuration/);
  });

  it('defaults local-first providers and media limits', () => {
    const env = validateEnv({
      DATABASE_URL: 'postgresql://opengym:opengym@localhost:5433/opengym',
      JWT_ACCESS_SECRET: 'a-very-secure-secret-with-at-least-32-chars',
    });

    expect(env.EMAIL_PROVIDER).toBe('noop');
    expect(env.PUSH_PROVIDER).toBe('noop');
    expect(env.STORAGE_DRIVER).toBe('local');
    expect(env.MEDIA_SIGNED_URL_TTL_SECONDS).toBe(300);
    expect(env.VIDEO_UPLOAD_MAX_BYTES).toBe(104857600);
    expect(env.SESSION_EDIT_WINDOW_DAYS).toBe(7);
    expect(env.SESSION_MAX_DURATION_HOURS).toBe(8);
  });

  it('requires S3 credentials only when STORAGE_DRIVER=s3', () => {
    const base = {
      DATABASE_URL: 'postgresql://opengym:opengym@localhost:5433/opengym',
      JWT_ACCESS_SECRET: 'a-very-secure-secret-with-at-least-32-chars',
      STORAGE_DRIVER: 's3',
    };
    expect(() => validateEnv(base)).toThrow(/S3_BUCKET/);
    expect(
      validateEnv({
        ...base,
        S3_BUCKET: 'movy',
        S3_REGION: 'us-east-1',
        S3_ACCESS_KEY_ID: 'key',
        S3_SECRET_ACCESS_KEY: 'secret',
      }).STORAGE_DRIVER,
    ).toBe('s3');
  });

  it('requires Blob credentials when STORAGE_DRIVER=blob', () => {
    const base = {
      DATABASE_URL: 'postgresql://opengym:opengym@localhost:5433/opengym',
      JWT_ACCESS_SECRET: 'a-very-secure-secret-with-at-least-32-chars',
      STORAGE_DRIVER: 'blob',
    };
    expect(() => validateEnv(base)).toThrow(/BLOB_READ_WRITE_TOKEN or BLOB_STORE_ID/);
    expect(
      validateEnv({
        ...base,
        BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_test',
      }).STORAGE_DRIVER,
    ).toBe('blob');
  });

  it('requires RESEND_API_KEY and EMAIL_FROM when EMAIL_PROVIDER=resend', () => {
    const base = {
      DATABASE_URL: 'postgresql://opengym:opengym@localhost:5433/opengym',
      JWT_ACCESS_SECRET: 'a-very-secure-secret-with-at-least-32-chars',
      EMAIL_PROVIDER: 'resend',
    };

    expect(() => validateEnv(base)).toThrow(/RESEND_API_KEY is required/);
    expect(() => validateEnv({ ...base, RESEND_API_KEY: 're_test' })).toThrow(
      /EMAIL_FROM is required/,
    );
    expect(
      validateEnv({
        ...base,
        RESEND_API_KEY: 're_test',
        EMAIL_FROM: 'Movy <noreply@example.com>',
      }).EMAIL_PROVIDER,
    ).toBe('resend');
  });
});
