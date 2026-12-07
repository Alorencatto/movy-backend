import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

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
