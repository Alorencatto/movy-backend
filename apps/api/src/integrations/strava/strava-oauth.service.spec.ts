import type { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../config/env.schema';
import type { PrismaService } from '../../database/prisma.service';
import type { StravaApiClient } from './strava-api.client';
import { StravaOauthService } from './strava-oauth.service';

describe('Strava OAuth callback destinations', () => {
  const settings: Partial<EnvConfig> = {
    NODE_ENV: 'test',
    STRAVA_CLIENT_ID: '123',
    STRAVA_CLIENT_SECRET: 'test',
    STRAVA_REDIRECT_URI: 'https://api.example/v1/integrations/strava/callback',
    STRAVA_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
    STRAVA_TOKEN_KEY_VERSION: 1,
    STRAVA_WORKER_SECRET: 'test',
    STRAVA_OAUTH_BASE_URL: 'https://www.strava.com',
    STRAVA_BACKFILL_DAYS: 90,
    STRAVA_CONSENT_POLICY_VERSION: 'test',
    MOVY_APP_STRAVA_REDIRECT: 'movy://integracoes/strava',
    MOVY_WEB_STRAVA_REDIRECT: 'https://painel.movy.app/integracoes/strava',
  };
  const config = { get: (key: keyof EnvConfig) => settings[key] } as ConfigService<EnvConfig, true>;
  const exchangeCode = jest.fn();
  const connection = { upsert: jest.fn() };
  const syncJob = { create: jest.fn() };
  let storedState: { stateHash: string; expiresAt: Date; usedAt: Date | null } | undefined;
  const prisma = {
    oauthState: {
      create: jest.fn(async ({ data }) => {
        storedState = { ...data, usedAt: null };
      }),
      findUnique: jest.fn(async ({ where }) =>
        storedState?.stateHash === where.stateHash
          ? { ...storedState, id: 'state', provider: 'STRAVA', userId: 'user' }
          : null,
      ),
      updateMany: jest.fn(async ({ where, data }) => {
        if (!storedState || storedState.usedAt || storedState.expiresAt <= where.expiresAt.gt) {
          return { count: 0 };
        }
        storedState.usedAt = data.usedAt;
        return { count: 1 };
      }),
    },
    $transaction: jest.fn(async (callback) => callback({ stravaConnection: connection, syncJob })),
  };

  const service = new StravaOauthService(
    prisma as unknown as PrismaService,
    { exchangeCode } as unknown as StravaApiClient,
    config,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    storedState = undefined;
  });

  it('keeps the authenticated web destination when consent is denied and rejects changes to the state', async () => {
    const { authorizationUrl } = await service.createConnectUrl('user', 'web');
    const state = new URL(authorizationUrl).searchParams.get('state')!;
    const changed = await service.handleCallback({
      state: state.replace(/^web\./, 'app.'),
      error: 'access_denied',
    });
    expect(service.getCallbackRedirect(changed)).toBe(
      'movy://integracoes/strava?status=erro&motivo=estado_invalido',
    );

    const declined = await service.handleCallback({ state, error: 'access_denied' });
    expect(service.getCallbackRedirect(declined)).toBe(
      'https://painel.movy.app/integracoes/strava?status=erro&motivo=acesso_negado',
    );
    expect(exchangeCode).not.toHaveBeenCalled();
  });

  it('returns to the app after persisting the connection and exchanges a code only once', async () => {
    exchangeCode.mockResolvedValue({
      athlete: { id: 42 },
      access_token: 'access',
      refresh_token: 'refresh',
      expires_at: 1_900_000_000,
    });
    const { authorizationUrl, expiresAt } = await service.createConnectUrl('user');
    expect(expiresAt).toBe(storedState?.expiresAt.toISOString());

    const state = new URL(authorizationUrl).searchParams.get('state')!;
    const results = await Promise.all([
      service.handleCallback({ state, code: 'code' }),
      service.handleCallback({ state, code: 'code' }),
    ]);
    expect(results.map((result) => service.getCallbackRedirect(result))).toEqual(
      expect.arrayContaining([
        'movy://integracoes/strava?status=ok',
        'movy://integracoes/strava?status=erro&motivo=estado_invalido',
      ]),
    );
    expect(exchangeCode).toHaveBeenCalledTimes(1);
    expect(connection.upsert).toHaveBeenCalledTimes(1);
    expect(syncJob.create).toHaveBeenCalledTimes(1);
  });
});
