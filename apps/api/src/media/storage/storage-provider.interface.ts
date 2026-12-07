import type { Readable } from 'node:stream';

export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');

export interface StorageProvider {
  save(storageKey: string, data: Buffer): Promise<void>;
  readStream(storageKey: string): Promise<Readable>;
  delete(storageKey: string): Promise<void>;
}
