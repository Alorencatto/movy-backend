import { ConfigService } from '@nestjs/config';
import { mkdtemp, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { AppException } from '../../common/errors/app.exception';
import type { EnvConfig } from '../../config/env.schema';
import { LocalStorageProvider } from './local-storage.provider';

describe('LocalStorageProvider', () => {
  let tmpDir: string;
  let provider: LocalStorageProvider;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opengym-storage-'));
    const configService = {
      get: (key: keyof EnvConfig) => (key === 'UPLOAD_DIR' ? tmpDir : undefined),
    } as unknown as ConfigService<EnvConfig, true>;
    provider = new LocalStorageProvider(configService);
    await provider.onModuleInit();
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('rejects path traversal and non-UUID storage keys', async () => {
    await expect(provider.save('../evil.png', Buffer.from('x'))).rejects.toThrow(AppException);
    await expect(provider.save('sub/file.png', Buffer.from('x'))).rejects.toThrow(AppException);
    await expect(provider.readStream('../../etc/passwd')).rejects.toThrow(AppException);
    await expect(provider.delete('..\\evil.png')).rejects.toThrow(AppException);
  });

  it('saves, reads, and deletes valid UUID-keyed files', async () => {
    const key = '11111111-1111-4111-8111-111111111111.png';
    await provider.save(key, Buffer.from('hello-png'));

    const stream = await provider.readStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    expect(Buffer.concat(chunks).toString('utf8')).toBe('hello-png');

    await provider.delete(key);
    await expect(provider.readStream(key)).rejects.toThrow(AppException);
  });
});
