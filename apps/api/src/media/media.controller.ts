import {
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
  Body,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { HandleUploadBody } from '@vercel/blob/client';
import type { Request, Response } from 'express';
import { type AuthUser, CurrentUser, Public } from '../common/auth/decorators';
import {
  BlobUploadSessionResponseDto,
  CreateBlobUploadSessionDto,
  MediaItemResponseDto,
  PublicMediaQueryDto,
  UploadMediaMetadataDto,
} from './dto/media.dto';
import { MediaService } from './media.service';

@ApiTags('Media')
@Controller()
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Post('media')
  @ApiBearerAuth()
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        purpose: { type: 'string', enum: ['EXERCISE', 'CHAT'], default: 'EXERCISE' },
        source: { type: 'string' },
        license: { type: 'string' },
        attribution: { type: 'string' },
      },
    },
  })
  @ApiOperation({
    summary:
      'Upload an exercise image or video via multipart/form-data (Vercel body limit ~4.5MB; use upload-session for larger files)',
  })
  @ApiResponse({
    status: 201,
    description: 'Media uploaded and metadata saved',
    type: MediaItemResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid file type or metadata' })
  @ApiResponse({ status: 413, description: 'File exceeds upload size limit' })
  upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() metadata: UploadMediaMetadataDto,
  ) {
    return this.mediaService.uploadMedia(user.id, file, metadata);
  }

  @Post('media/upload-session')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Create a Vercel Blob client-upload session for large media (bypass Function 4.5MB body limit)',
  })
  @ApiResponse({
    status: 201,
    description: 'Upload session created for @vercel/blob/client upload()',
    type: BlobUploadSessionResponseDto,
  })
  createUploadSession(@CurrentUser() user: AuthUser, @Body() dto: CreateBlobUploadSessionDto) {
    return this.mediaService.createBlobUploadSession(user.id, dto);
  }

  @Public()
  @Post('media/blob-upload')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Vercel Blob client-upload token endpoint and completion webhook (Bearer required for token generation)',
  })
  @ApiResponse({ status: 200, description: 'Upload token or completion ack' })
  blobUpload(
    @Req() req: Request,
    @Headers('authorization') authorization: string | undefined,
    @Body() body: HandleUploadBody,
  ) {
    const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? req.protocol;
    const host = req.get('host') ?? 'localhost';
    const requestUrl = `${proto}://${host}${req.originalUrl}`;
    return this.mediaService.handleBlobClientUpload({
      body,
      requestUrl,
      authorizationHeader: authorization,
    });
  }

  @Get('me/media')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List active media owned by the authenticated user' })
  @ApiResponse({ status: 200, description: 'Owned media list' })
  listOwned(@CurrentUser() user: AuthUser) {
    return this.mediaService.listOwnedMedia(user.id);
  }

  @Delete('media/:id')
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soft-delete owned media and detach from exercises' })
  @ApiResponse({ status: 200, description: 'Media deleted' })
  deleteOwned(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.mediaService.softDeleteOwnedMedia(user.id, id);
  }

  @Post('media/:id/signed-url')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a short-lived signed URL for media suitable for img/video src' })
  @ApiResponse({ status: 201, description: 'Signed URL created' })
  @ApiResponse({ status: 404, description: 'Media not found or inaccessible' })
  createSignedUrl(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.mediaService.createSignedUrl(id, user.id);
  }

  @Get('media/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Stream authorized media asset with Bearer token (supports Range)' })
  @ApiResponse({ status: 200, description: 'Media stream' })
  @ApiResponse({ status: 206, description: 'Partial media stream' })
  @ApiResponse({ status: 404, description: 'Media not found or inaccessible' })
  async getMedia(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('range') rangeHeader: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const result = await this.mediaService.getAuthorizedMediaStream(id, user.id, rangeHeader);
    this.applyMediaHeaders(
      res,
      result.mimeType,
      result.byteSize,
      true,
      result.range,
      result.purpose,
    );
    return result.stream;
  }

  @Public()
  @Get('public/media/:id')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: 'Stream media via short-lived signed URL (supports Range)' })
  @ApiResponse({ status: 200, description: 'Media stream' })
  @ApiResponse({ status: 206, description: 'Partial media stream' })
  @ApiResponse({ status: 404, description: 'Invalid, expired, or unknown media signature' })
  async getPublicSignedMedia(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: PublicMediaQueryDto,
    @Headers('range') rangeHeader: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const result = await this.mediaService.getSignedMediaStream(
      id,
      query.exp,
      query.sig,
      rangeHeader,
    );
    this.applyMediaHeaders(
      res,
      result.mimeType,
      result.byteSize,
      false,
      result.range,
      result.purpose,
    );
    return result.stream;
  }

  private applyMediaHeaders(
    res: Response,
    mimeType: string,
    byteSize: number,
    privateCache: boolean,
    range: { start: number; end: number; length: number } | null,
    purpose: 'EXERCISE' | 'CHAT',
  ): void {
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Cache-Control',
      purpose === 'CHAT'
        ? 'private, no-store'
        : privateCache
          ? 'private, max-age=3600'
          : 'private, max-age=60',
    );

    if (range) {
      res.status(HttpStatus.PARTIAL_CONTENT);
      res.setHeader('Content-Length', String(range.length));
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${byteSize}`);
    } else {
      res.setHeader('Content-Length', String(byteSize));
    }
  }
}
