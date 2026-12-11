import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSign } from 'node:crypto';
import type { EnvConfig } from '../config/env.schema';
import { PushDeliveryError, type PushMessage, type PushProvider } from './push.types';

/**
 * FCM HTTP v1 minimal client. Only used when PUSH_PROVIDER=fcm.
 * Local/default installs keep PUSH_PROVIDER=noop and never hit the network.
 */
@Injectable()
export class FcmPushProvider implements PushProvider {
  private readonly logger = new Logger(FcmPushProvider.name);
  private readonly projectId: string;
  private readonly clientEmail: string;
  private readonly privateKey: string;
  private cachedToken: { value: string; expiresAtMs: number } | null = null;

  constructor(configService: ConfigService<EnvConfig, true>) {
    this.projectId = configService.get('FCM_PROJECT_ID', { infer: true }) ?? '';
    this.clientEmail = configService.get('FCM_CLIENT_EMAIL', { infer: true }) ?? '';
    this.privateKey = (configService.get('FCM_PRIVATE_KEY', { infer: true }) ?? '').replace(
      /\\n/g,
      '\n',
    );
  }

  async send(message: PushMessage): Promise<{ providerMessageId: string | null }> {
    const accessToken = await this.getAccessToken();
    const response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${this.projectId}/messages:send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({
          message: {
            token: message.token,
            android: { priority: 'HIGH' },
            data: {
              ...message.data,
              title: message.title,
              message: message.body,
              ...(message.channel ? { channelId: message.channel } : {}),
              ...(message.categoryId ? { categoryId: message.categoryId } : {}),
            },
          },
        }),
      },
    );

    if (!response.ok) {
      const errorBody = await response.text();
      this.logger.error({
        event: 'push.failed',
        provider: 'fcm',
        status: response.status,
      });
      throw new PushDeliveryError(response.status, response.status === 404 && errorBody.includes('UNREGISTERED'));
    }

    const payload = (await response.json()) as { name?: string };
    return { providerMessageId: payload.name ?? null };
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && this.cachedToken.expiresAtMs > Date.now() + 60_000) {
      return this.cachedToken.value;
    }

    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(
      JSON.stringify({
        iss: this.clientEmail,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    ).toString('base64url');
    const unsigned = `${header}.${claim}`;
    const signer = createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const signature = signer.sign(this.privateKey, 'base64url');
    const assertion = `${unsigned}.${signature}`;

    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(5000),
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    if (!tokenResponse.ok) {
      throw new Error(`Failed to obtain FCM access token (${tokenResponse.status})`);
    }

    const tokenPayload = (await tokenResponse.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.cachedToken = {
      value: tokenPayload.access_token,
      expiresAtMs: Date.now() + tokenPayload.expires_in * 1000,
    };
    return tokenPayload.access_token;
  }
}
