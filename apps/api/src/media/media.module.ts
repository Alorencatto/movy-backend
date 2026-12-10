import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AuthModule } from '../auth/auth.module';
import type { EnvConfig } from '../config/env.schema';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { BlobStorageProvider } from './storage/blob-storage.provider';
import { LocalStorageProvider } from './storage/local-storage.provider';
import { S3StorageProvider } from './storage/s3-storage.provider';
import { STORAGE_PROVIDER } from './storage/storage-provider.interface';

@Module({
  imports: [
    AuthModule,
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvConfig, true>) => {
        const imageLimit = configService.get('UPLOAD_MAX_BYTES', { infer: true });
        const videoLimit = configService.get('VIDEO_UPLOAD_MAX_BYTES', { infer: true });
        return {
          storage: memoryStorage(),
          limits: {
            fileSize: Math.max(imageLimit, videoLimit, 50 * 1024 * 1024),
            files: 1,
          },
        };
      },
    }),
  ],
  controllers: [MediaController],
  providers: [
    MediaService,
    LocalStorageProvider,
    S3StorageProvider,
    BlobStorageProvider,
    {
      provide: STORAGE_PROVIDER,
      inject: [ConfigService, LocalStorageProvider, S3StorageProvider, BlobStorageProvider],
      useFactory: (
        configService: ConfigService<EnvConfig, true>,
        local: LocalStorageProvider,
        s3: S3StorageProvider,
        blob: BlobStorageProvider,
      ) => {
        const driver = configService.get('STORAGE_DRIVER', { infer: true });
        if (driver === 's3') return s3;
        if (driver === 'blob') return blob;
        return local;
      },
    },
  ],
  exports: [MediaService],
})
export class MediaModule {}
