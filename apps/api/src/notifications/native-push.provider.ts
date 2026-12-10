import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sign } from 'node:crypto';
import { connect } from 'node:http2';
import { isIP } from 'node:net';
import { sendNotification } from 'web-push';
import type { EnvConfig } from '../config/env.schema';
import { FcmPushProvider } from './fcm-push.provider';
import { PushDeliveryError, type PushMessage, type PushProvider } from './push.types';

export function parseWebSubscription(token: string) {
  const value = JSON.parse(token) as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  const url = new URL(value.endpoint ?? '');
  const host = url.hostname;
  const supportedHost = host === 'fcm.googleapis.com'
    || host === 'updates.push.services.mozilla.com'
    || host.endsWith('.notify.windows.com')
    || host.endsWith('.push.apple.com');
  if (url.protocol !== 'https:' || url.port || url.username || url.password || isIP(host)
    || !supportedHost || !value.keys?.p256dh || !value.keys.auth
    || !/^[A-Za-z0-9_-]+$/.test(value.keys.p256dh) || !/^[A-Za-z0-9_-]+$/.test(value.keys.auth)) {
    throw new Error('Invalid Web Push subscription');
  }
  return { endpoint: url.toString(), keys: { p256dh: value.keys.p256dh, auth: value.keys.auth } };
}

@Injectable()
export class NativePushProvider implements PushProvider {
  private jwt?: { value: string; expiresAt: number };

  constructor(
    private readonly config: ConfigService<EnvConfig, true>,
    private readonly fcm: FcmPushProvider,
  ) {}

  async send(message: PushMessage): Promise<{ providerMessageId: string | null }> {
    switch (message.platform) {
      case 'IOS': {
        let result = await this.apns(message, 'api.push.apple.com');
        if (result.reason === 'BadDeviceToken') {
          result = await this.apns(message, 'api.sandbox.push.apple.com');
        }
        if (result.status !== 200) {
          throw new PushDeliveryError(result.status, result.status === 410
            || result.reason === 'Unregistered' || result.reason === 'BadDeviceToken');
        }
        return { providerMessageId: result.id };
      }
      case 'WEB': {
        let subscription;
        try {
          subscription = parseWebSubscription(message.token);
        } catch {
          throw new PushDeliveryError(400, true);
        }
        const publicKey = this.config.get('VAPID_PUBLIC_KEY', { infer: true });
        const privateKey = this.config.get('VAPID_PRIVATE_KEY', { infer: true });
        const subject = this.config.get('VAPID_SUBJECT', { infer: true });
        if (!publicKey || !privateKey || !subject) throw new PushDeliveryError(503);
        try {
          await sendNotification(subscription, JSON.stringify({
            title: message.title, body: message.body, url: message.url ?? '/', tag: message.tag,
          }), {
            vapidDetails: { publicKey, privateKey, subject },
            TTL: 86400,
            urgency: message.channel === 'mensagens' || message.channel === 'agenda' ? 'high' : 'normal',
            timeout: 5000,
          });
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode ?? 503;
          throw new PushDeliveryError(status, status === 404 || status === 410);
        }
        return { providerMessageId: null };
      }
      default:
        return this.fcm.send(message);
    }
  }

  private apnsToken() {
    if (this.jwt && this.jwt.expiresAt > Date.now()) return this.jwt.value;
    const team = this.config.get('APNS_TEAM_ID', { infer: true });
    const keyId = this.config.get('APNS_KEY_ID', { infer: true });
    const key = this.config.get('APNS_PRIVATE_KEY', { infer: true })?.replace(/\\n/g, '\n');
    if (!team || !keyId || !key) throw new PushDeliveryError(503);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const claims = `${encode({ alg: 'ES256', kid: keyId })}.${encode({ iss: team, iat: Math.floor(Date.now() / 1000) })}`;
    const signature = sign('sha256', Buffer.from(claims), { key, dsaEncoding: 'ieee-p1363' });
    this.jwt = { value: `${claims}.${signature.toString('base64url')}`, expiresAt: Date.now() + 50 * 60_000 };
    return this.jwt.value;
  }

  private apns(message: PushMessage, host: string) {
    const authorization = `bearer ${this.apnsToken()}`;
    if (!/^[0-9a-f]+$/i.test(message.token)) throw new PushDeliveryError(400, true);
    return new Promise<{ status: number; reason?: string; id: string | null }>((resolve, reject) => {
      const client = connect(`https://${host}`);
      client.on('error', reject);
      const request = client.request({
        ':method': 'POST',
        ':path': `/3/device/${message.token}`,
        authorization,
        'apns-topic': this.config.get('APNS_TOPIC', { infer: true }),
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'content-type': 'application/json',
      });
      request.setTimeout(5000, () => client.destroy(new PushDeliveryError(503)));
      let status = 500;
      let id: string | null = null;
      let responseBody = '';
      request.setEncoding('utf8');
      request.on('error', reject);
      request.on('response', (headers) => {
        status = headers[':status'] ?? 500;
        id = typeof headers['apns-id'] === 'string' ? headers['apns-id'] : null;
      });
      request.on('data', (chunk: string) => { responseBody += chunk; });
      request.on('end', () => {
        client.close();
        let reason: string | undefined;
        try { reason = responseBody ? (JSON.parse(responseBody) as { reason?: string }).reason : undefined; } catch { reason = undefined; }
        resolve({ status, reason, id });
      });
      request.end(JSON.stringify({
        aps: {
          alert: { title: message.title, body: message.body },
          sound: 'default',
          badge: message.badge,
          'thread-id': message.tag,
          'mutable-content': 1,
        },
        ...message.data,
      }));
    });
  }
}
