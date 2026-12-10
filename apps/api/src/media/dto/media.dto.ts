import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

import { chatContentTypes, type ChatContentType } from '../chat-media.util';

export class UploadMediaMetadataDto {
  @ApiPropertyOptional({ enum: ['EXERCISE', 'CHAT'], default: 'EXERCISE' })
  @IsOptional()
  @IsIn(['EXERCISE', 'CHAT'])
  purpose?: 'EXERCISE' | 'CHAT';

  @ApiPropertyOptional({ example: 'user_upload', maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  source?: string;

  @ApiPropertyOptional({ example: 'proprietary', maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  license?: string;

  @ApiPropertyOptional({ example: 'Recorded by Personal Trainer', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  attribution?: string;
}

export class CreateBlobUploadSessionDto extends UploadMediaMetadataDto {
  @ApiProperty({
    enum: Object.keys(chatContentTypes),
    example: 'image/jpeg',
  })
  @IsString()
  @IsIn(Object.keys(chatContentTypes))
  contentType!: ChatContentType;
}

export class PublicMediaQueryDto {
  @ApiProperty({ description: 'Unix expiry timestamp (seconds) from the signed URL' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  exp!: number;

  @ApiProperty({ description: 'HMAC signature for media access' })
  @IsString()
  @MaxLength(128)
  sig!: string;
}

export class BlobUploadSessionResponseDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Deterministic MediaAsset ID that will be created when the blob upload completes',
  })
  mediaId!: string;

  @ApiProperty({ example: '8a1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e.mp4' })
  pathname!: string;

  @ApiProperty({ enum: Object.keys(chatContentTypes) })
  contentType!: string;

  @ApiProperty({ example: 104857600 })
  maximumSizeInBytes!: number;

  @ApiProperty({ example: '/v1/media/blob-upload' })
  handleUploadUrl!: string;

  @ApiProperty({ enum: ['private'], example: 'private' })
  access!: 'private';

  @ApiProperty({
    description: 'JSON string to pass directly as clientPayload to @vercel/blob upload()',
  })
  clientPayload!: string;
}

export class MediaItemResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'image/jpeg' })
  mimeType!: string;

  @ApiProperty({ example: 245810 })
  byteSize!: number;

  @ApiProperty({ example: 'user_upload' })
  source!: string;

  @ApiProperty({ example: 'proprietary' })
  license!: string;

  @ApiPropertyOptional({ nullable: true })
  attribution!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
  @ApiPropertyOptional({ type: Number, nullable: true })
  durationSeconds!: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  width!: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  height!: number | null;
}
