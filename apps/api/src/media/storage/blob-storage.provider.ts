import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { del, get, put } from '@vercel/blob';
import { Readable } from 'node:stream';
import { AppException } from '../../common/errors/app.exception';
import type { StorageProvider } from './storage-provider.interface';

const SAFE_STORAGE_KEY_RE =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(jpg|png|webp|mp4|heic|mov|m4a|aac|mp3)$/;

@Injectable()
export class BlobStorageProvider implements StorageProvider {
  private readonly logger = new Logger(BlobStorageProvider.name);

  async save(storageKey: string, data: Buffer): Promise<void> {
    this.assertSafeKey(storageKey);
    try {
      await put(storageKey, data, {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: true,
      });
    } catch (error) {
      this.logger.error({
        event: 'blob.put.failed',
        storageKey,
        message: error instanceof Error ? error.message : String(error),
      });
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
    this.assertSafeKey(storageKey);

    const headers: Record<string, string> = {};
    if (options?.start !== undefined && options?.end !== undefined) {
      headers.Range = `bytes=${options.start}-${options.end}`;
    }

    let result: Awaited<ReturnType<typeof get>>;
    try {
      result = await get(storageKey, {
        access: 'private',
        headers,
      });
    } catch (error) {
      this.logger.error({
        event: 'blob.get.failed',
        storageKey,
        message: error instanceof Error ? error.message : String(error),
      });
      throw new AppException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_ERROR,
        'Failed to read media object.',
      );
    }

    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Media file not found.');
    }

    return Readable.fromWeb(result.stream as import('stream/web').ReadableStream);
  }

  async delete(storageKey: string): Promise<void> {
    this.assertSafeKey(storageKey);
    try {
      await del(storageKey);
    } catch (error) {
      this.logger.error({
        event: 'blob.del.failed',
        storageKey,
        message: error instanceof Error ? error.message : String(error),
      });
      throw new AppException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_ERROR,
        'Failed to delete media object.',
      );
    }
  }

  private assertSafeKey(storageKey: string): void {
    if (!SAFE_STORAGE_KEY_RE.test(storageKey)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid storage key.',
      );
    }
  }
}
