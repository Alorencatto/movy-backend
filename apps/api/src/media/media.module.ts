import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { EnvConfig } from '../config/env.schema';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { LocalStorageProvider } from './storage/local-storage.provider';
import { S3StorageProvider } from './storage/s3-storage.provider';
import { STORAGE_PROVIDER } from './storage/storage-provider.interface';

@Module({
  imports: [
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvConfig, true>) => {
        const imageLimit = configService.get('UPLOAD_MAX_BYTES', { infer: true });
        const videoLimit = configService.get('VIDEO_UPLOAD_MAX_BYTES', { infer: true });
        return {
          storage: memoryStorage(),
          limits: {
            fileSize: Math.max(imageLimit, videoLimit),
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
    {
      provide: STORAGE_PROVIDER,
      inject: [ConfigService, LocalStorageProvider, S3StorageProvider],
      useFactory: (
        configService: ConfigService<EnvConfig, true>,
        local: LocalStorageProvider,
        s3: S3StorageProvider,
      ) => {
        const driver = configService.get('STORAGE_DRIVER', { infer: true });
        return driver === 's3' ? s3 : local;
      },
    },
  ],
  exports: [MediaService],
})
export class MediaModule {}
