import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { generateOpaqueToken, sha256Hex } from '../../common/crypto/crypto.util';
import { AppException } from '../../common/errors/app.exception';
import { type EnvConfig, isStravaConfigured } from '../../config/env.schema';
import { PrismaService } from '../../database/prisma.service';
import { StravaApiClient, StravaApiError } from './strava-api.client';
import { StravaTokenCrypto } from './strava-token-crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const REFRESH_SKEW_SECONDS = 300;

@Injectable()
export class StravaOauthService {
  private readonly logger = new Logger(StravaOauthService.name);
  private readonly crypto: StravaTokenCrypto | null;
  private readonly configured: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly api: StravaApiClient,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {
    const snapshot = {
      NODE_ENV: config.get('NODE_ENV', { infer: true }),
      STRAVA_CLIENT_ID: config.get('STRAVA_CLIENT_ID', { infer: true }),
      STRAVA_CLIENT_SECRET: config.get('STRAVA_CLIENT_SECRET', { infer: true }),
      STRAVA_REDIRECT_URI: config.get('STRAVA_REDIRECT_URI', { infer: true }),
      STRAVA_TOKEN_ENCRYPTION_KEY: config.get('STRAVA_TOKEN_ENCRYPTION_KEY', { infer: true }),
      STRAVA_WORKER_SECRET: config.get('STRAVA_WORKER_SECRET', { infer: true }),
    } as EnvConfig;
    this.configured = isStravaConfigured(snapshot);
    this.crypto = snapshot.STRAVA_TOKEN_ENCRYPTION_KEY
      ? new StravaTokenCrypto(
          snapshot.STRAVA_TOKEN_ENCRYPTION_KEY,
          config.get('STRAVA_TOKEN_KEY_VERSION', { infer: true }),
        )
      : null;
  }

  assertConfigured(): void {
    if (!this.configured || !this.crypto) {
      throw new AppException(
        HttpStatus.SERVICE_UNAVAILABLE,
        ErrorCode.STRAVA_NOT_CONFIGURED,
        'Strava integration is not configured.',
      );
    }
  }

  isConfigured(): boolean {
    return this.configured;
  }

  getRedirectBase(): string {
    return this.config.get('MOVY_APP_STRAVA_REDIRECT', { infer: true });
  }

  getWebhookVerifyToken(): string | undefined {
    return this.config.get('STRAVA_WEBHOOK_VERIFY_TOKEN', { infer: true });
  }

  getWebhookSubscriptionId(): string | undefined {
    return this.config.get('STRAVA_WEBHOOK_SUBSCRIPTION_ID', { infer: true });
  }

  getWorkerSecret(): string | undefined {
    return this.config.get('STRAVA_WORKER_SECRET', { infer: true });
  }

  getCronSecret(): string | undefined {
    return this.config.get('CRON_SECRET', { infer: true });
  }

  getBackfillDays(): number {
    return this.config.get('STRAVA_BACKFILL_DAYS', { infer: true });
  }

  async createConnectUrl(userId: string): Promise<{ authorizationUrl: string }> {
    this.assertConfigured();
    const state = generateOpaqueToken(32);
    const stateHash = sha256Hex(state);
    await this.prisma.oauthState.create({
      data: {
        userId,
        provider: 'STRAVA',
        stateHash,
        expiresAt: new Date(Date.now() + STATE_TTL_MS),
      },
    });

    const params = new URLSearchParams({
      client_id: this.config.get('STRAVA_CLIENT_ID', { infer: true })!,
      redirect_uri: this.config.get('STRAVA_REDIRECT_URI', { infer: true })!,
      response_type: 'code',
      approval_prompt: 'auto',
      scope: 'read,activity:read_all',
      state,
    });

    const oauthBase = this.config.get('STRAVA_OAUTH_BASE_URL', { infer: true });
    return {
      authorizationUrl: `${oauthBase}/oauth/authorize?${params}`,
    };
  }

  async handleCallback(params: {
    code?: string;
    state?: string;
    scope?: string;
    error?: string;
  }): Promise<{ status: 'connected' | 'denied' | 'error'; userId?: string }> {
    this.assertConfigured();
    if (params.error === 'access_denied') {
      return { status: 'denied' };
    }
    if (!params.code || !params.state) {
      return { status: 'error' };
    }

    const stateHash = sha256Hex(params.state);
    const oauthState = await this.prisma.oauthState.findUnique({ where: { stateHash } });
    if (
      !oauthState ||
      oauthState.usedAt ||
      oauthState.expiresAt.getTime() < Date.now() ||
      oauthState.provider !== 'STRAVA'
    ) {
      return { status: 'error' };
    }

    await this.prisma.oauthState.update({
      where: { id: oauthState.id },
      data: { usedAt: new Date() },
    });

    const token = await this.api.exchangeCode(params.code);
    if (!token.athlete?.id) {
      return { status: 'error' };
    }

    const keyVersion = this.config.get('STRAVA_TOKEN_KEY_VERSION', { infer: true });
    const accessEnc = this.crypto!.encrypt(token.access_token, oauthState.userId);
    const refreshEnc = this.crypto!.encrypt(token.refresh_token, oauthState.userId);
    const scope = params.scope ?? token.scope ?? 'read,activity:read_all';
    const consentPolicyVer = this.config.get('STRAVA_CONSENT_POLICY_VERSION', { infer: true });

    await this.prisma.stravaConnection.upsert({
      where: { userId: oauthState.userId },
      create: {
        userId: oauthState.userId,
        athleteId: BigInt(token.athlete.id),
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: new Date(token.expires_at * 1000),
        keyVersion,
        scope,
        consentAt: new Date(),
        consentPolicyVer,
        revokedAt: null,
        lastSyncError: null,
      },
      update: {
        athleteId: BigInt(token.athlete.id),
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: new Date(token.expires_at * 1000),
        keyVersion,
        scope,
        consentAt: new Date(),
        consentPolicyVer,
        revokedAt: null,
        lastSyncError: null,
      },
    });

    const from = Math.floor((Date.now() - this.getBackfillDays() * 86_400_000) / 1000);
    await this.prisma.syncJob.create({
      data: {
        type: 'BACKFILL_ACTIVITIES',
        userId: oauthState.userId,
        payload: { from, page: 1 },
      },
    });

    this.logger.log({ event: 'strava.connected', userId: oauthState.userId });
    return { status: 'connected', userId: oauthState.userId };
  }

  async getStatus(userId: string) {
    this.assertConfigured();
    const conn = await this.prisma.stravaConnection.findUnique({ where: { userId } });
    if (!conn) {
      return {
        connected: false,
        athleteId: null,
        scope: null,
        connectedAt: null,
        lastSyncAt: null,
        status: 'DISCONNECTED' as const,
      };
    }
    let status: 'CONNECTED' | 'EXPIRED' | 'REVOKED' | 'ERROR' = 'CONNECTED';
    if (conn.revokedAt) status = 'REVOKED';
    else if (conn.lastSyncError) status = 'ERROR';
    else if (conn.tokenExpiresAt.getTime() < Date.now()) status = 'EXPIRED';

    return {
      connected: !conn.revokedAt,
      athleteId: conn.athleteId.toString(),
      scope: conn.scope,
      connectedAt: conn.consentAt.toISOString(),
      lastSyncAt: conn.lastSyncAt?.toISOString() ?? null,
      status,
    };
  }

  async getValidAccessToken(userId: string): Promise<string> {
    this.assertConfigured();
    const conn = await this.prisma.stravaConnection.findUnique({ where: { userId } });
    if (!conn || conn.revokedAt) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.STRAVA_NOT_CONNECTED,
        'Strava is not connected.',
      );
    }

    const remaining = (conn.tokenExpiresAt.getTime() - Date.now()) / 1000;
    if (remaining > REFRESH_SKEW_SECONDS) {
      return this.crypto!.decrypt(conn.accessTokenEnc, userId);
    }

    return this.refreshWithCas(userId, conn.refreshTokenEnc);
  }

  private async refreshWithCas(userId: string, expectedRefreshEnc: string): Promise<string> {
    const currentRefresh = this.crypto!.decrypt(expectedRefreshEnc, userId);
    let token;
    try {
      token = await this.api.refreshToken(currentRefresh);
    } catch (error) {
      if (error instanceof StravaApiError && (error.status === 400 || error.status === 401)) {
        await this.prisma.stravaConnection.update({
          where: { userId },
          data: {
            revokedAt: new Date(),
            lastSyncError: 'refresh_rejected',
            accessTokenEnc: this.crypto!.encrypt('revoked', userId),
            refreshTokenEnc: this.crypto!.encrypt('revoked', userId),
          },
        });
        await this.prisma.syncJob.create({
          data: {
            type: 'REVOKE_CONNECTION',
            userId,
            payload: { reason: 'refresh_rejected' },
          },
        });
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.STRAVA_REVOKED,
          'Strava connection revoked.',
        );
      }
      throw error;
    }

    const accessEnc = this.crypto!.encrypt(token.access_token, userId);
    const refreshEnc = this.crypto!.encrypt(token.refresh_token, userId);

    const updated = await this.prisma.stravaConnection.updateMany({
      where: { userId, refreshTokenEnc: expectedRefreshEnc, revokedAt: null },
      data: {
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: new Date(token.expires_at * 1000),
        lastSyncError: null,
      },
    });

    if (updated.count === 0) {
      const again = await this.prisma.stravaConnection.findUnique({ where: { userId } });
      if (!again || again.revokedAt) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.STRAVA_REVOKED,
          'Strava connection revoked.',
        );
      }
      return this.crypto!.decrypt(again.accessTokenEnc, userId);
    }

    return token.access_token;
  }

  async disconnect(userId: string): Promise<void> {
    this.assertConfigured();
    const conn = await this.prisma.stravaConnection.findUnique({ where: { userId } });
    if (!conn) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.STRAVA_NOT_CONNECTED,
        'Strava is not connected.',
      );
    }

    if (!conn.revokedAt) {
      try {
        const access = this.crypto!.decrypt(conn.accessTokenEnc, userId);
        await this.api.deauthorize(access);
      } catch (error) {
        this.logger.warn({
          event: 'strava.deauthorize_failed',
          userId,
          error: error instanceof Error ? error.message : 'unknown',
        });
      }
    }

    await this.prisma.stravaConnection.update({
      where: { userId },
      data: {
        revokedAt: new Date(),
        accessTokenEnc: this.crypto!.encrypt('revoked', userId),
        refreshTokenEnc: this.crypto!.encrypt('revoked', userId),
      },
    });

    await this.prisma.syncJob.create({
      data: {
        type: 'REVOKE_CONNECTION',
        userId,
        payload: { reason: 'user_disconnect' },
      },
    });

    this.logger.log({ event: 'strava.disconnected', userId });
  }
}
