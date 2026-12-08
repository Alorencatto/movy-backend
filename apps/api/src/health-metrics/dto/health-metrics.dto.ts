import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HealthMetricSource, HealthMetricType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class HealthMetricSampleDto {
  @ApiProperty({ format: 'uuid', description: 'Client-generated UUID for idempotency' })
  @IsUUID()
  id!: string;

  @ApiProperty({ enum: HealthMetricType })
  @IsEnum(HealthMetricType)
  type!: HealthMetricType;

  @ApiProperty({ format: 'date-time' })
  @IsDateString()
  recordedAt!: string;

  @ApiProperty({ example: 142 })
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  @Max(1_000_000)
  value!: number;

  @ApiProperty({ example: 'bpm' })
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  unit!: string;

  @ApiProperty({ enum: HealthMetricSource })
  @IsEnum(HealthMetricSource)
  source!: HealthMetricSource;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  sessionId?: string | null;

  @ApiPropertyOptional({
    description: 'Stable source reference (HealthKit UUID, etc.)',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  rawRef?: string | null;
}

export class BatchHealthMetricsDto {
  @ApiProperty({ type: [HealthMetricSampleDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => HealthMetricSampleDto)
  samples!: HealthMetricSampleDto[];
}

export class HealthMetricsQueryDto {
  @ApiProperty({ format: 'date-time', example: '2026-01-01T00:00:00.000Z' })
  @IsDateString()
  from!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-01T23:59:59.000Z' })
  @IsDateString()
  to!: string;

  @ApiPropertyOptional({ enum: HealthMetricType })
  @IsOptional()
  @IsEnum(HealthMetricType)
  type?: HealthMetricType;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  sessionId?: string;
}
