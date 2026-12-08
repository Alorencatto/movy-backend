import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PushPlatform } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpsertDeviceTokenDto {
  @ApiProperty({ enum: PushPlatform })
  @IsEnum(PushPlatform)
  platform!: PushPlatform;

  @ApiProperty({ example: 'fcm-or-apns-token' })
  @IsString()
  @MinLength(8)
  @MaxLength(512)
  token!: string;

  @ApiPropertyOptional({ example: '1.0.0' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  appVersion?: string;
}
