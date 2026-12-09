import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM token encryption.
 * Wire format: `v<keyVersion>:<iv-b64>:<tag-b64>:<cipher-b64>`
 * AAD = userId (prevents token reuse across users).
 */
export class StravaTokenCrypto {
  private readonly key: Buffer;
  private readonly keyVersion: number;

  constructor(keyBase64: string, keyVersion = 1) {
    const key = Buffer.from(keyBase64, 'base64');
    if (key.length !== 32) {
      throw new Error('STRAVA_TOKEN_ENCRYPTION_KEY must be base64 of 32 bytes');
    }
    this.key = key;
    this.keyVersion = keyVersion;
  }

  encrypt(plaintext: string, userId: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(userId, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v${this.keyVersion}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  decrypt(payload: string, userId: string): string {
    const parts = payload.split(':');
    if (parts.length !== 4 || !parts[0]?.startsWith('v')) {
      throw new Error('Invalid encrypted token format');
    }
    const iv = Buffer.from(parts[1]!, 'base64');
    const tag = Buffer.from(parts[2]!, 'base64');
    const data = Buffer.from(parts[3]!, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAAD(Buffer.from(userId, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }
}
