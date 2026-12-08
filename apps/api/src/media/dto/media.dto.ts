import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class UploadMediaMetadataDto {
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
