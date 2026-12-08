import { HttpStatus, Inject, Injectable, StreamableFile } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { AppException } from '../common/errors/app.exception';
import type { EnvConfig } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import type { UploadMediaMetadataDto } from './dto/media.dto';
import { parseBytesRange } from './media-range.util';
import { signMediaAccess, verifyMediaAccessSignature } from './media-signed-url.util';
import { STORAGE_PROVIDER, type StorageProvider } from './storage/storage-provider.interface';

interface DetectedFileType {
  mimeType: string;
  extension: 'jpg' | 'png' | 'webp' | 'mp4';
}

const ALLOWED_CLIENT_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.mp4']);

@Injectable()
export class MediaService {
  private readonly maxBytes: number;
  private readonly videoMaxBytes: number;
  private readonly signedUrlTtlSeconds: number;
  private readonly signingSecret: string;
  private readonly publicApiBaseUrl: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    configService: ConfigService<EnvConfig, true>,
  ) {
    this.maxBytes = configService.get('UPLOAD_MAX_BYTES', { infer: true });
    this.videoMaxBytes = configService.get('VIDEO_UPLOAD_MAX_BYTES', { infer: true });
    this.signedUrlTtlSeconds = configService.get('MEDIA_SIGNED_URL_TTL_SECONDS', { infer: true });
    this.signingSecret = configService.get('JWT_ACCESS_SECRET', { infer: true });
    this.publicApiBaseUrl = configService.get('PUBLIC_API_BASE_URL', { infer: true });
  }

  async uploadMedia(
    ownerId: string,
    file: Express.Multer.File | undefined,
    metadata: UploadMediaMetadataDto,
  ) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Non-empty file is required.',
      );
    }

    this.validateOriginalFilename(file.originalname);
    const detected = this.detectFileTypeByMagicBytes(file.buffer);
    if (!detected) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Unsupported or invalid file content. Allowed types: JPEG, PNG, WEBP, MP4.',
      );
    }

    const limit = detected.extension === 'mp4' ? this.videoMaxBytes : this.maxBytes;
    if (file.buffer.length > limit) {
      throw new AppException(
        HttpStatus.PAYLOAD_TOO_LARGE,
        ErrorCode.PAYLOAD_TOO_LARGE,
        `File exceeds maximum size of ${limit} bytes.`,
      );
    }

    const storageKey = `${randomUUID()}.${detected.extension}`;
    await this.storage.save(storageKey, file.buffer);

    try {
      const asset = await this.prisma.mediaAsset.create({
        data: {
          storageKey,
          mimeType: detected.mimeType,
          byteSize: file.buffer.length,
          ownerId,
          source: metadata.source?.trim() || 'user_upload',
          license: metadata.license?.trim() || 'proprietary',
          attribution: metadata.attribution?.trim() || null,
        },
        select: {
          id: true,
          mimeType: true,
          byteSize: true,
          source: true,
          license: true,
          attribution: true,
          createdAt: true,
        },
      });

      return {
        ...asset,
        createdAt: asset.createdAt.toISOString(),
      };
    } catch (error) {
      // Prevent orphan files on disk if database persistence fails
      await this.storage.delete(storageKey).catch(() => undefined);
      throw error;
    }
  }

  async createSignedUrl(mediaId: string, requesterId: string) {
    const asset = await this.findActiveMediaOrThrow(mediaId);
    const authorized = await this.canUserReadMedia(asset.id, asset.ownerId, requesterId);
    if (!authorized) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Media not found.');
    }

    const expiresAtUnix = Math.floor(Date.now() / 1000) + this.signedUrlTtlSeconds;
    const signature = signMediaAccess(mediaId, expiresAtUnix, this.signingSecret);
    const pathWithQuery = `/v1/public/media/${mediaId}?exp=${expiresAtUnix}&sig=${signature}`;
    const base = this.publicApiBaseUrl?.replace(/\/+$/, '');

    return {
      path: pathWithQuery,
      url: base ? `${base}${pathWithQuery}` : pathWithQuery,
      expiresAt: new Date(expiresAtUnix * 1000).toISOString(),
    };
  }

  async getAuthorizedMediaStream(
    mediaId: string,
    requesterId: string,
    rangeHeader?: string,
  ): Promise<{
    stream: StreamableFile;
    mimeType: string;
    byteSize: number;
    range: { start: number; end: number; length: number } | null;
  }> {
    const asset = await this.findActiveMediaOrThrow(mediaId);
    const authorized = await this.canUserReadMedia(asset.id, asset.ownerId, requesterId);
    if (!authorized) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Media not found.');
    }

    return this.openMediaStream(asset, rangeHeader);
  }

  async getSignedMediaStream(
    mediaId: string,
    expiresAtUnix: number,
    signature: string,
    rangeHeader?: string,
  ): Promise<{
    stream: StreamableFile;
    mimeType: string;
    byteSize: number;
    range: { start: number; end: number; length: number } | null;
  }> {
    if (!verifyMediaAccessSignature(mediaId, expiresAtUnix, signature, this.signingSecret)) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Media not found.');
    }

    const asset = await this.findActiveMediaOrThrow(mediaId);
    return this.openMediaStream(asset, rangeHeader);
  }

  async listOwnedMedia(ownerId: string) {
    const items = await this.prisma.mediaAsset.findMany({
      where: { ownerId, status: 'ACTIVE' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        mimeType: true,
        byteSize: true,
        source: true,
        license: true,
        attribution: true,
        durationSeconds: true,
        width: true,
        height: true,
        createdAt: true,
      },
    });

    return {
      items: items.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
      })),
    };
  }

  async softDeleteOwnedMedia(ownerId: string, mediaId: string) {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: mediaId, ownerId },
      select: { id: true, status: true, storageKey: true },
    });
    if (!asset) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Media not found.');
    }
    if (asset.status === 'ACTIVE') {
      await this.prisma.$transaction(async (tx) => {
        await tx.exerciseMedia.deleteMany({ where: { mediaAssetId: asset.id } });
        await tx.mediaAsset.update({
          where: { id: asset.id },
          data: { status: 'DELETED' },
        });
      });
      await this.storage.delete(asset.storageKey).catch(() => undefined);
    }
    return { deleted: true };
  }

  private async findActiveMediaOrThrow(mediaId: string) {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: {
        id: mediaId,
        status: 'ACTIVE',
      },
      select: {
        id: true,
        storageKey: true,
        mimeType: true,
        byteSize: true,
        ownerId: true,
      },
    });

    if (!asset) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Media not found.');
    }

    return asset;
  }

  private async openMediaStream(
    asset: {
      storageKey: string;
      mimeType: string;
      byteSize: number;
    },
    rangeHeader?: string,
  ): Promise<{
    stream: StreamableFile;
    mimeType: string;
    byteSize: number;
    range: { start: number; end: number; length: number } | null;
  }> {
    const range = parseBytesRange(rangeHeader, asset.byteSize);
    const readable = await this.storage.readStream(
      asset.storageKey,
      range ? { start: range.start, end: range.end } : undefined,
    );
    return {
      stream: new StreamableFile(readable),
      mimeType: asset.mimeType,
      byteSize: asset.byteSize,
      range,
    };
  }

  private async canUserReadMedia(
    mediaId: string,
    ownerId: string | null,
    requesterId: string,
  ): Promise<boolean> {
    // Global library media or owned media
    if (ownerId === null || ownerId === requesterId) {
      return true;
    }

    // Student actively linked to the media owner can read media attached to their assigned routines
    const activeLink = await this.prisma.trainerStudentLink.findFirst({
      where: {
        trainerId: ownerId,
        studentId: requesterId,
        status: 'ACTIVE',
      },
      select: { id: true },
    });

    if (!activeLink) {
      return false;
    }

    const sharedInRoutine = await this.prisma.routine.findFirst({
      where: {
        authorId: ownerId,
        traineeId: requesterId,
        workouts: {
          some: {
            exercises: {
              some: {
                exercise: {
                  media: {
                    some: {
                      mediaAssetId: mediaId,
                    },
                  },
                },
              },
            },
          },
        },
      },
      select: { id: true },
    });

    return sharedInRoutine !== null;
  }

  private validateOriginalFilename(originalname: string): void {
    if (
      !originalname ||
      originalname.includes('\0') ||
      originalname.includes('..') ||
      originalname.includes('/') ||
      originalname.includes('\\')
    ) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid filename.',
      );
    }

    const ext = path.extname(originalname).toLowerCase();
    if (ext && !ALLOWED_CLIENT_EXTENSIONS.has(ext)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Unsupported file extension.',
      );
    }
  }

  private detectFileTypeByMagicBytes(buf: Buffer): DetectedFileType | null {
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { mimeType: 'image/jpeg', extension: 'jpg' };
    }
    if (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return { mimeType: 'image/png', extension: 'png' };
    }
    if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return { mimeType: 'image/webp', extension: 'webp' };
    }
    if (buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
      return { mimeType: 'video/mp4', extension: 'mp4' };
    }
    return null;
  }
}
