import { HttpStatus, Inject, Injectable, Logger, StreamableFile } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ErrorCode } from '@open-gym/domain';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import type { JwtPayload } from '../auth/jwt.strategy';
import { AppException } from '../common/errors/app.exception';
import type { EnvConfig } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import type { CreateBlobUploadSessionDto, UploadMediaMetadataDto } from './dto/media.dto';
import { parseBytesRange } from './media-range.util';
import { signMediaAccess, verifyMediaAccessSignature } from './media-signed-url.util';
import { STORAGE_PROVIDER, type StorageProvider } from './storage/storage-provider.interface';

interface DetectedFileType {
  mimeType: string;
  extension: 'jpg' | 'png' | 'webp' | 'mp4';
}

export interface AvatarView {
  mediaId: string;
  mimeType: string;
  path: string;
  url: string;
  expiresAt: string;
}

interface BlobUploadTokenPayload {
  userId: string;
  source: string;
  license: string;
  attribution: string | null;
}

const ALLOWED_CLIENT_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.mp4']);
const SAFE_STORAGE_KEY_RE =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(jpg|png|webp|mp4)$/;
const CONTENT_TYPE_TO_EXTENSION: Record<
  CreateBlobUploadSessionDto['contentType'],
  DetectedFileType['extension']
> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
};
const EXTENSION_TO_CONTENT_TYPE: Record<DetectedFileType['extension'], string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
};

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly maxBytes: number;
  private readonly videoMaxBytes: number;
  private readonly signedUrlTtlSeconds: number;
  private readonly signingSecret: string;
  private readonly publicApiBaseUrl: string | undefined;
  private readonly storageDriver: EnvConfig['STORAGE_DRIVER'];
  private readonly authDisabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<EnvConfig, true>,
  ) {
    this.maxBytes = configService.get('UPLOAD_MAX_BYTES', { infer: true });
    this.videoMaxBytes = configService.get('VIDEO_UPLOAD_MAX_BYTES', { infer: true });
    this.signedUrlTtlSeconds = configService.get('MEDIA_SIGNED_URL_TTL_SECONDS', { infer: true });
    this.signingSecret = configService.get('JWT_ACCESS_SECRET', { infer: true });
    this.publicApiBaseUrl = configService.get('PUBLIC_API_BASE_URL', { infer: true });
    this.storageDriver = configService.get('STORAGE_DRIVER', { infer: true });
    this.authDisabled = configService.get('AUTH_DISABLED', { infer: true });
  }

  createBlobUploadSession(ownerId: string, dto: CreateBlobUploadSessionDto) {
    if (this.storageDriver !== 'blob') {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Client Blob upload is only available when STORAGE_DRIVER=blob.',
      );
    }

    const mediaId = randomUUID();
    const extension = CONTENT_TYPE_TO_EXTENSION[dto.contentType];
    const pathname = `${mediaId}.${extension}`;
    const maximumSizeInBytes = extension === 'mp4' ? this.videoMaxBytes : this.maxBytes;

    return {
      mediaId,
      pathname,
      contentType: dto.contentType,
      maximumSizeInBytes,
      handleUploadUrl: '/v1/media/blob-upload',
      access: 'private' as const,
      clientPayload: JSON.stringify({
        mediaId,
        source: dto.source?.trim() || 'user_upload',
        license: dto.license?.trim() || 'proprietary',
        attribution: dto.attribution?.trim() || null,
        ownerId,
      }),
    };
  }

  async handleBlobClientUpload(input: {
    body: HandleUploadBody;
    requestUrl: string;
    authorizationHeader?: string;
  }): Promise<unknown> {
    if (this.storageDriver !== 'blob') {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Client Blob upload is only available when STORAGE_DRIVER=blob.',
      );
    }

    const token = this.configService.get('BLOB_READ_WRITE_TOKEN', { infer: true });
    if (!token) {
      throw new AppException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_ERROR,
        'BLOB_READ_WRITE_TOKEN is required for client uploads.',
      );
    }

    try {
      return await handleUpload({
        body: input.body,
        request: new Request(input.requestUrl, { method: 'POST' }),
        token,
        onBeforeGenerateToken: async (pathname, clientPayload) => {
          if (!SAFE_STORAGE_KEY_RE.test(pathname)) {
            throw new Error('Invalid pathname. Use the pathname from POST /v1/media/upload-session.');
          }

          const ownerId = await this.resolveUploadOwnerId(input.authorizationHeader);
          const extension = pathname.split('.').pop() as DetectedFileType['extension'];
          const contentType = EXTENSION_TO_CONTENT_TYPE[extension];
          const maximumSizeInBytes = extension === 'mp4' ? this.videoMaxBytes : this.maxBytes;

          let source = 'user_upload';
          let license = 'proprietary';
          let attribution: string | null = null;
          if (clientPayload) {
            try {
              const parsed = JSON.parse(clientPayload) as {
                source?: string;
                license?: string;
                attribution?: string | null;
                ownerId?: string;
              };
              source = parsed.source?.trim() || source;
              license = parsed.license?.trim() || license;
              attribution = parsed.attribution?.trim() || null;
              if (parsed.ownerId && parsed.ownerId !== ownerId) {
                throw new Error('Upload session owner mismatch.');
              }
            } catch (error) {
              if (error instanceof Error && error.message === 'Upload session owner mismatch.') {
                throw error;
              }
              // Ignore malformed client payload and keep defaults.
            }
          }

          return {
            access: 'private',
            allowedContentTypes: [contentType],
            maximumSizeInBytes,
            addRandomSuffix: false,
            allowOverwrite: false,
            tokenPayload: JSON.stringify({
              userId: ownerId,
              source,
              license,
              attribution,
            } satisfies BlobUploadTokenPayload),
          };
        },
        onUploadCompleted: async ({ blob, tokenPayload }) => {
          await this.persistCompletedBlobUpload(blob, tokenPayload ?? null);
        },
      });
    } catch (error) {
      this.logger.warn({
        event: 'blob.client_upload.failed',
        message: error instanceof Error ? error.message : String(error),
      });
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        error instanceof Error ? error.message : 'Blob upload handling failed.',
      );
    }
  }

  async uploadMedia(
    ownerId: string,
    file: Express.Multer.File | undefined,
    metadata: UploadMediaMetadataDto,
    options?: { imagesOnly?: boolean },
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
    if (options?.imagesOnly && detected.extension === 'mp4') {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Avatar must be an image (JPEG, PNG or WEBP).',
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

    return this.buildSignedAccess(mediaId);
  }

  /**
   * Builds a signed access payload for an already-authorized avatar media asset.
   * Callers must ensure the requester is allowed to see this media.
   */
  buildAvatarView(media: { id: string; mimeType: string } | null): AvatarView | null {
    if (!media) {
      return null;
    }
    const signed = this.buildSignedAccess(media.id);
    return {
      mediaId: media.id,
      mimeType: media.mimeType,
      ...signed,
    };
  }

  async assertOwnedActiveImage(mediaId: string, ownerId: string): Promise<{
    id: string;
    mimeType: string;
  }> {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: {
        id: mediaId,
        ownerId,
        status: 'ACTIVE',
      },
      select: { id: true, mimeType: true },
    });
    if (!asset) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Media not found.');
    }
    if (!asset.mimeType.startsWith('image/')) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Avatar must be an image (JPEG, PNG or WEBP).',
      );
    }
    return asset;
  }

  private buildSignedAccess(mediaId: string): {
    path: string;
    url: string;
    expiresAt: string;
  } {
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

  async deleteStorageObjects(storageKeys: string[]): Promise<void> {
    await Promise.all(
      storageKeys.map((key) => this.storage.delete(key).catch(() => undefined)),
    );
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

    // Profile avatar of a user with an active trainer↔student link
    const avatarOwner = await this.prisma.user.findFirst({
      where: {
        avatarMediaId: mediaId,
        status: 'ACTIVE',
        OR: [
          {
            trainerLinks: {
              some: { studentId: requesterId, status: 'ACTIVE' },
            },
          },
          {
            studentLinks: {
              some: { trainerId: requesterId, status: 'ACTIVE' },
            },
          },
        ],
      },
      select: { id: true },
    });
    if (avatarOwner) {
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

  private async persistCompletedBlobUpload(
    blob: { pathname: string; contentType?: string | null; size?: number },
    tokenPayload: string | null,
  ): Promise<void> {
    if (!SAFE_STORAGE_KEY_RE.test(blob.pathname)) {
      throw new Error('Uploaded blob pathname is invalid.');
    }

    let meta: BlobUploadTokenPayload = {
      userId: '',
      source: 'user_upload',
      license: 'proprietary',
      attribution: null,
    };
    if (tokenPayload) {
      try {
        meta = { ...meta, ...(JSON.parse(tokenPayload) as BlobUploadTokenPayload) };
      } catch {
        throw new Error('Invalid upload token payload.');
      }
    }
    if (!meta.userId) {
      throw new Error('Upload token payload missing userId.');
    }

    const extension = blob.pathname.split('.').pop() as DetectedFileType['extension'];
    const mimeType = blob.contentType || EXTENSION_TO_CONTENT_TYPE[extension];
    const existing = await this.prisma.mediaAsset.findFirst({
      where: { storageKey: blob.pathname },
      select: { id: true },
    });
    if (existing) {
      return;
    }

    const stem = blob.pathname.split('.')[0];
    const deterministicId =
      stem && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stem)
        ? stem
        : undefined;

    await this.prisma.mediaAsset.create({
      data: {
        ...(deterministicId ? { id: deterministicId } : {}),
        storageKey: blob.pathname,
        mimeType,
        byteSize: blob.size ?? 0,
        ownerId: meta.userId,
        source: meta.source || 'user_upload',
        license: meta.license || 'proprietary',
        attribution: meta.attribution,
      },
    });
  }

  private async resolveUploadOwnerId(authorizationHeader?: string): Promise<string> {
    if (this.authDisabled) {
      const configuredId = this.configService.get('DEV_USER_ID', { infer: true });
      if (configuredId) {
        return configuredId;
      }
      const devUser = await this.prisma.user.findUnique({
        where: { email: 'dev@opengym.local' },
        select: { id: true },
      });
      if (!devUser) {
        throw new Error('Dev user not found for AUTH_DISABLED Blob upload.');
      }
      return devUser.id;
    }

    const match = authorizationHeader?.match(/^Bearer\s+(.+)$/i);
    if (!match?.[1]) {
      throw new Error('Authentication required.');
    }

    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(match[1]);
    } catch {
      throw new Error('Authentication required.');
    }

    if (!payload?.sub || payload.type !== 'access') {
      throw new Error('Invalid token.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, status: true },
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new Error('Session invalid.');
    }
    return user.id;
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
