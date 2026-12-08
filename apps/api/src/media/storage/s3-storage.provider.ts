import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { createHmac, createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { AppException } from '../../common/errors/app.exception';
import type { EnvConfig } from '../../config/env.schema';
import type { StorageProvider } from './storage-provider.interface';

/**
 * Minimal S3-compatible provider via signed HTTP requests (no AWS SDK required).
 * Only instantiated when STORAGE_DRIVER=s3 and credentials are present.
 */
@Injectable()
export class S3StorageProvider implements StorageProvider {
  private readonly logger = new Logger(S3StorageProvider.name);
  private readonly bucket: string;
  private readonly region: string;
  private readonly endpoint: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly forcePathStyle: boolean;

  constructor(configService: ConfigService<EnvConfig, true>) {
    this.bucket = configService.get('S3_BUCKET', { infer: true }) ?? '';
    this.region = configService.get('S3_REGION', { infer: true }) ?? 'us-east-1';
    this.endpoint =
      configService.get('S3_ENDPOINT', { infer: true }) ??
      `https://s3.${this.region}.amazonaws.com`;
    this.accessKeyId = configService.get('S3_ACCESS_KEY_ID', { infer: true }) ?? '';
    this.secretAccessKey = configService.get('S3_SECRET_ACCESS_KEY', { infer: true }) ?? '';
    this.forcePathStyle = configService.get('S3_FORCE_PATH_STYLE', { infer: true });
  }

  async save(storageKey: string, data: Buffer): Promise<void> {
    const response = await this.signedFetch('PUT', storageKey, {
      body: data,
      contentType: 'application/octet-stream',
    });
    if (!response.ok) {
      const error = await response.text();
      this.logger.error({ event: 's3.put.failed', status: response.status, error: error.slice(0, 300) });
      throw new AppException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_ERROR,
        'Failed to store media object.',
      );
    }
  }

  async readStream(
    storageKey: string,
    options?: { start?: number; end?: number },
  ): Promise<Readable> {
    const headers: Record<string, string> = {};
    if (options?.start !== undefined && options?.end !== undefined) {
      headers.Range = `bytes=${options.start}-${options.end}`;
    }
    const response = await this.signedFetch('GET', storageKey, { headers });
    if (response.status === 404) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Media file not found.');
    }
    if (!response.ok || !response.body) {
      throw new AppException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_ERROR,
        'Failed to read media object.',
      );
    }
    return Readable.fromWeb(response.body as import('stream/web').ReadableStream);
  }

  async delete(storageKey: string): Promise<void> {
    const response = await this.signedFetch('DELETE', storageKey);
    if (!response.ok && response.status !== 404) {
      throw new AppException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_ERROR,
        'Failed to delete media object.',
      );
    }
  }

  private objectUrl(storageKey: string): URL {
    const base = this.endpoint.replace(/\/+$/, '');
    if (this.forcePathStyle) {
      return new URL(`${base}/${this.bucket}/${storageKey}`);
    }
    const host = new URL(base);
    return new URL(`${host.protocol}//${this.bucket}.${host.host}/${storageKey}`);
  }

  private async signedFetch(
    method: string,
    storageKey: string,
    options?: { body?: Buffer; contentType?: string; headers?: Record<string, string> },
  ): Promise<Response> {
    const url = this.objectUrl(storageKey);
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = createHash('sha256')
      .update(options?.body ?? '')
      .digest('hex');

    const headers: Record<string, string> = {
      host: url.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...(options?.headers ?? {}),
    };
    if (options?.contentType) {
      headers['content-type'] = options.contentType;
    }

    const signedHeaders = Object.keys(headers)
      .map((k) => k.toLowerCase())
      .sort()
      .join(';');
    const canonicalHeaders = Object.keys(headers)
      .map((k) => k.toLowerCase())
      .sort()
      .map((k) => `${k}:${headers[Object.keys(headers).find((h) => h.toLowerCase() === k)!].trim()}\n`)
      .join('');
    const canonicalRequest = [
      method,
      url.pathname,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n');
    const signingKey = this.getSignatureKey(dateStamp);
    const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const init: RequestInit = {
      method,
      headers,
    };
    if (options?.body) {
      init.body = Uint8Array.from(options.body) as unknown as BodyInit;
    }
    return fetch(url, init);
  }

  private getSignatureKey(dateStamp: string): Buffer {
    const kDate = createHmac('sha256', `AWS4${this.secretAccessKey}`).update(dateStamp).digest();
    const kRegion = createHmac('sha256', kDate).update(this.region).digest();
    const kService = createHmac('sha256', kRegion).update('s3').digest();
    return createHmac('sha256', kService).update('aws4_request').digest();
  }
}
