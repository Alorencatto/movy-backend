import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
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
import type { Response } from 'express';
import { type AuthUser, CurrentUser } from '../common/auth/decorators';
import { UploadMediaMetadataDto } from './dto/media.dto';
import { MediaService } from './media.service';

@ApiTags('Media')
@ApiBearerAuth()
@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        source: { type: 'string' },
        license: { type: 'string' },
        attribution: { type: 'string' },
      },
    },
  })
  @ApiOperation({ summary: 'Upload an exercise image or video via multipart/form-data' })
  @ApiResponse({ status: 201, description: 'Media uploaded and metadata saved' })
  @ApiResponse({ status: 400, description: 'Invalid file type or metadata' })
  @ApiResponse({ status: 413, description: 'File exceeds upload size limit' })
  upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() metadata: UploadMediaMetadataDto,
  ) {
    return this.mediaService.uploadMedia(user.id, file, metadata);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Stream authorized media asset' })
  @ApiResponse({ status: 200, description: 'Media stream' })
  @ApiResponse({ status: 404, description: 'Media not found or inaccessible' })
  async getMedia(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const result = await this.mediaService.getAuthorizedMediaStream(id, user.id);
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('Content-Length', String(result.byteSize));
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return result.stream;
  }
}
