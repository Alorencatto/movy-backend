import { HttpStatus, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { createReadStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { Readable } from 'node:stream';
import { AppException } from '../../common/errors/app.exception';
import type { EnvConfig } from '../../config/env.schema';
import type { StorageProvider } from './storage-provider.interface';

const SAFE_STORAGE_KEY_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(jpg|png|webp|mp4)$/;

@Injectable()
export class LocalStorageProvider implements StorageProvider, OnModuleInit {
  private readonly baseDir: string;

  constructor(configService: ConfigService<EnvConfig, true>) {
    const uploadDir = configService.get('UPLOAD_DIR', { infer: true });
    this.baseDir = path.resolve(process.cwd(), uploadDir);
  }

  async onModuleInit(): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
  }

  async save(storageKey: string, data: Buffer): Promise<void> {
    const targetPath = this.resolveSafePath(storageKey);
    const tempPath = `${targetPath}.tmp-${Date.now()}`;
    try {
      await mkdir(this.baseDir, { recursive: true });
      await writeFile(tempPath, data, { flag: 'wx' });
      await rename(tempPath, targetPath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async readStream(
    storageKey: string,
    options?: { start?: number; end?: number },
  ): Promise<Readable> {
    const targetPath = this.resolveSafePath(storageKey);
    try {
      await stat(targetPath);
    } catch {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Media file not found.');
    }
    return createReadStream(targetPath, {
      start: options?.start,
      end: options?.end,
    });
  }

  async delete(storageKey: string): Promise<void> {
    const targetPath = this.resolveSafePath(storageKey);
    await rm(targetPath, { force: true });
  }

  private resolveSafePath(storageKey: string): string {
    if (!SAFE_STORAGE_KEY_RE.test(storageKey)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid storage key.',
      );
    }
    const resolved = path.resolve(this.baseDir, storageKey);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid storage path.',
      );
    }
    return resolved;
  }
}
