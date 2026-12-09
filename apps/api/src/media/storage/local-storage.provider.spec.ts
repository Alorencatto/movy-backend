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
  let previousVercel: string | undefined;
  let previousLambda: string | undefined;

  beforeEach(async () => {
    previousVercel = process.env.VERCEL;
    previousLambda = process.env.AWS_LAMBDA_FUNCTION_NAME;
    delete process.env.VERCEL;
    delete process.env.AWS_LAMBDA_FUNCTION_NAME;

    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opengym-storage-'));
    const configService = {
      get: (key: keyof EnvConfig) => {
        if (key === 'UPLOAD_DIR') return tmpDir;
        if (key === 'STORAGE_DRIVER') return 'local';
        return undefined;
      },
    } as unknown as ConfigService<EnvConfig, true>;
    provider = new LocalStorageProvider(configService);
    await provider.onModuleInit();
  });

  afterEach(async () => {
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
    if (previousLambda === undefined) delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    else process.env.AWS_LAMBDA_FUNCTION_NAME = previousLambda;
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
