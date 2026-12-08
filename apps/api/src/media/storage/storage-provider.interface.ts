import type { Readable } from 'node:stream';

export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');

export interface StorageReadOptions {
  start?: number;
  end?: number;
}

export interface StorageProvider {
  save(storageKey: string, data: Buffer): Promise<void>;
  readStream(storageKey: string, options?: StorageReadOptions): Promise<Readable>;
  delete(storageKey: string): Promise<void>;
}
